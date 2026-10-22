import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "argon2";
import { randomUUID } from "node:crypto";
const password = "synthetic-recovery-password";

async function fixture() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55439" || url.pathname !== "/buckets_test") throw new Error("Isolated local QA DB required");
  const db = new PrismaClient();
  const user = await db.user.create({ data: { email: `cancel-${randomUUID()}@example.test`, passwordHash: await hash(password) } });
  const contact = await db.contact.create({ data: { userId: user.id, name: "Lucio sintético", normalizedName: "lucio sintetico" } });
  const category = await db.bucket.create({ data: { userId: user.id, name: "Comidas sintéticas", currency: "ARS" } });
  const payment = await db.bucket.create({ data: { userId: user.id, name: "Reserva Visa sintética", currency: "ARS" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Banco sintético", type: "bank", currency: "ARS" } });
  const card = await db.account.create({ data: { userId: user.id, name: "Visa sintética", type: "credit_card", currency: "ARS", paymentBucketId: payment.id } });
  await db.bucketPeriod.create({ data: { bucketId: category.id, allocated: "20000", sourceCurrency: "ARS", periodStart: new Date("2026-10-01") } });
  await db.movement.create({ data: { userId: user.id, type: "income", occurredAt: new Date(), accountToId: bank.id, amountTo: "30000", currencyTo: "ARS" } });
  const original = await db.movement.create({ data: {
    userId: user.id, type: "credit_expense", occurredAt: new Date(), description: "Facturas · fixture QA", sharedWith: contact.name,
    accountToId: card.id, amountTo: "8400", currencyTo: "ARS", bucketId: category.id, bucketToId: payment.id,
    bucketDelta: "-4200", bucketCoveredDelta: "-4200", aRecuperar: "4200",
  } });
  await db.contactLedgerEntry.create({ data: { userId: user.id, contactId: contact.id, currency: "ARS", amount: "4200", kind: "expense_credit", sourceMovementId: original.id } });
  const recovery = await db.recovery.create({ data: { userId: user.id, movementId: original.id, amount: "4200", currency: "ARS" } });
  const cashReceipt = await db.movement.create({ data: { userId: user.id, type: "income", source: "recovery", occurredAt: new Date(), accountToId: bank.id, amountTo: "30", currencyTo: "ARS", description: "Cobro anterior sintético" } });
  const settledExpense = await db.movement.create({ data: { userId: user.id, type: "expense", occurredAt: new Date(), accountFromId: bank.id, amountFrom: "60", currencyFrom: "ARS", bucketId: category.id, bucketDelta: "-30", aRecuperar: "30", sharedWith: "Otro contacto sintético" } });
  const settled = await db.recovery.create({ data: { userId: user.id, movementId: settledExpense.id, amount: "30", currency: "ARS", status: "settled", settlementKind: "cash", settlementMovementId: cashReceipt.id } });
  return { db, user, contact, bank, original, recovery, settled };
}

for (const surface of ["web", "native"] as const) test(`${surface}: cancellation lifecycle, errors, retries and audit`, async ({ page, request }, testInfo) => {
  const f = await fixture();
  try {
    const beforeMoney = await f.db.movement.findMany({ where: { userId: f.user.id, OR: [{ accountFromId: { not: null } }, { accountToId: { not: null } }] }, orderBy: { id: "asc" } });
    const count = () => f.db.movement.count({ where: { userId: f.user.id, source: "recovery_cancellation" } });
    if (surface === "web") {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto("/login");
      await page.getByPlaceholder("Email").fill(f.user.email);
      await page.getByPlaceholder("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await page.waitForURL("**/");
      await page.goto("/movimientos");
    } else {
      await page.setViewportSize({ width: 390, height: 844 });
      const auth = await request.post("/api/mobile/auth/login", { data: { email: f.user.email, password } });
      expect(auth.ok()).toBe(true);
      const session = await auth.json();
      await page.addInitScript((data) => sessionStorage.setItem("synthetic-recovery-fixture", JSON.stringify(data)), { userId: f.user.id, accessToken: session.accessToken, accounts: [f.bank] });
      await page.goto("http://127.0.0.1:3140");
    }
    const details = page.locator("details").filter({ has: page.getByText("Cancelar sin cobro", { exact: true }) });
    const summary = details.locator("summary");
    await summary.click();
    const reason = details.getByLabel("Motivo del acuerdo sin cobro");
    const amount = details.getByLabel("Importe a cancelar");
    const confirm = details.getByRole("button", { name: "Confirmar cancelación sin cobro" });
    await expect(details.getByText(/todavía no se puede deshacer/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    await reason.fill("   ");
    await expect(confirm).toBeDisabled();
    await reason.fill("Acuerdo no monetario · prueba local");
    await page.screenshot({ path: testInfo.outputPath(`${surface}-form.png`), fullPage: true });
    await summary.click();
    expect(await count()).toBe(0);
    await page.goto("http://127.0.0.1:3139/login");
    await page.goBack();
    await summary.click();
    await expect(reason).toHaveValue("");
    expect(await count()).toBe(0);
    await reason.fill("Acuerdo no monetario · prueba local");
    await amount.fill("5000");
    await confirm.click();
    await expect(details.getByRole("alert")).toContainText("saldo pendiente");
    expect(await count()).toBe(0);
    await page.screenshot({ path: testInfo.outputPath(`${surface}-error.png`), fullPage: true });
    await amount.fill("1000");
    let aborted = false;
    const ids: string[] = [];
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const body = req.postData() ?? "";
      const isCancellation = req.method() === "POST" && (req.url().includes("recovery.cancel") || body.includes('"recoveryCancel"'));
      if (!isCancellation) return route.continue();
      const id = body.match(/"clientMutationId":"([^"]+)"/)?.[1];
      if (id) ids.push(id);
      if (!aborted) { aborted = true; return route.abort("failed"); }
      await route.continue();
    });
    await confirm.click();
    await expect(details.getByRole("alert")).toBeVisible();
    expect(await count()).toBe(0);
    // Both click events reach the same render; the synchronous pending guard wins.
    await confirm.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect.poll(count).toBe(1);
    await expect(page.getByRole("heading", { name: "Cancelados sin cobro" })).toBeVisible();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect((await f.db.recovery.findUniqueOrThrow({ where: { id: f.recovery.id } })).amount.toString()).toBe("3200");
    await summary.click();
    await expect(amount).toHaveValue("3200");
    await page.screenshot({ path: testInfo.outputPath(`${surface}-partial.png`), fullPage: true });
    await reason.fill("Saldo final por acuerdo · prueba local");
    await confirm.click();
    await expect.poll(count).toBe(2);
    await expect(details).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Cancelados sin cobro" })).toBeVisible();
    if (surface === "web") {
      await expect(page.getByText("Cancelación auditada · sin deshacer")).toHaveCount(2);
      for (const text of ["Acuerdo no monetario · prueba local", "Saldo final por acuerdo · prueba local"]) {
        const row = page.locator('[data-slot="card"]').filter({ hasText: `Ajuste de saldo · Cancelación sin cobro: ${text}` });
        await expect(row.getByRole("button", { name: "Borrar" })).toHaveCount(0);
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`${surface}-cancelled.png`), fullPage: true });
    expect(await f.db.recovery.count({ where: { userId: f.user.id, status: "cancelled" } })).toBe(2);
    expect(await f.db.recovery.findUnique({ where: { id: f.settled.id } })).toMatchObject({ status: "settled", settlementKind: "cash" });
    expect(await f.db.movement.findUnique({ where: { id: f.original.id } })).toEqual(f.original);
    expect(await f.db.movement.findMany({ where: { userId: f.user.id, OR: [{ accountFromId: { not: null } }, { accountToId: { not: null } }] }, orderBy: { id: "asc" } })).toEqual(beforeMoney);
    expect((await f.db.contactLedgerEntry.aggregate({ where: { contactId: f.contact.id }, _sum: { amount: true } }))._sum.amount?.toString()).toBe("0");
    if (surface === "web") await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally { await f.db.$disconnect(); }
});
