import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "argon2";
import { randomUUID } from "node:crypto";
const password = "synthetic-payment-password";
for (const surface of ["web", "native"] as const) test(`${surface}: preserve settled recovery while correcting the payment method`, async ({ page, request }, info) => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55439" || url.pathname !== "/buckets_test") throw new Error("Isolated QA DB required");
  const db = new PrismaClient();
  try {
    const user = await db.user.create({ data: { email: `payment-${randomUUID()}@test.invalid`, passwordHash: await hash(password), fxRateUsdArs: "1610" } });
    const bank = await db.account.create({ data: { userId: user.id, name: "Galicia sintética", type: "bank", currency: "ARS" } });
    const category = await db.bucket.create({ data: { userId: user.id, name: "Supermercado sintético", currency: "ARS" } });
    const payment = await db.bucket.create({ data: { userId: user.id, name: "Pago Visa sintética", currency: "ARS" } });
    const card = await db.account.create({ data: { userId: user.id, name: "Visa sintética", type: "credit_card", currency: "ARS", paymentBucketId: payment.id } });
    await db.bucketPeriod.create({ data: { bucketId: category.id, sourceCurrency: "ARS", allocated: "17750", periodStart: new Date("2026-10-01") } });
    const auth = await request.post("/api/mobile/auth/login", { data: { email: user.email, password } });
    expect(auth.ok()).toBe(true); const session = await auth.json();
    const api = async (operation: string, input: unknown) => {
      const r = await request.post("/api/features", { headers: { Authorization: `Bearer ${session.accessToken}` }, data: { operation, input } });
      expect(r.ok()).toBe(true); return (await r.json()).data;
    };
    await api("movementCreate", { type: "income", accountToId: bank.id, amountTo: "1106766.25" });
    const expense = await api("movementCreate", { type: "expense", accountFromId: bank.id, amountFrom: "25000", bucketId: category.id, bucketAmount: "17750", sharedWith: "Cami sintética", description: "Barista sintético" });
    const contact = await db.contact.findFirstOrThrow({ where: { userId: user.id } });
    await api("contactsSettle", { contactId: contact.id, accountId: bank.id, currency: "ARS", direction: "receive", amount: "7250", netMutual: true, reason: "Cobro sintético", clientMutationId: randomUUID() });
    const recoveries = await db.recovery.findMany({ where: { userId: user.id } });
    const ledger = await db.contactLedgerEntry.findMany({ where: { userId: user.id }, orderBy: { sequence: "asc" } });
    const receipts = await db.contactSettlement.findMany({ where: { userId: user.id } });
    if (surface === "web") {
      await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/login");
      await page.getByPlaceholder("Email").fill(user.email); await page.getByPlaceholder("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click(); await page.waitForURL("**/");
      await page.goto(`/historial?q=${expense.id}`);
    } else {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(data => sessionStorage.setItem("synthetic-payment-fixture", JSON.stringify(data)), { accessToken: session.accessToken });
      await page.goto("http://127.0.0.1:3140/");
    }
    await page.locator(".history-row-summary").filter({ hasText: "Barista sintético" }).click();
    await page.getByRole("button", { name: "Corregir pago a tarjeta", exact: true }).click();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    expect(await db.movement.count({ where: { userId: user.id, source: "payment_method_correction" } })).toBe(0);
    await page.getByRole("button", { name: "Corregir pago a tarjeta", exact: true }).click();
    await page.getByLabel("Tarjeta correcta").selectOption(card.id);
    await page.getByRole("button", { name: "Revisar corrección" }).click();
    const confirm = page.getByRole("button", { name: "Confirmar corrección de pago" });
    await expect(page.getByRole("region", { name: "Vista previa de corrección" })).toContainText("1.114.016,25");
    await expect(confirm).toBeDisabled();
    await page.getByLabel("Motivo de la corrección").fill("Barista fue con Visa, no débito");
    await page.screenshot({ path: info.outputPath(`${surface}-preview.png`), fullPage: true });
    let drop = true; const keys: string[] = [];
    await page.route("**/api/features", async route => {
      const data = route.request().postDataJSON();
      if (data.operation !== "paymentCorrectionApply") return route.continue();
      keys.push(data.input.clientMutationId); const response = await route.fetch();
      if (drop) { drop = false; return route.abort("failed"); } await route.fulfill({ response });
    });
    await confirm.click(); await expect(page.getByRole("alert")).toBeVisible();
    expect(await db.movement.count({ where: { userId: user.id, source: "payment_method_correction" } })).toBe(1);
    await confirm.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(page.getByRole("status").filter({ hasText: "Corrección registrada" })).toBeVisible();
    expect(new Set(keys).size).toBe(1);
    expect(await db.movement.count({ where: { userId: user.id, source: "payment_method_correction" } })).toBe(1);
    expect(await db.recovery.findMany({ where: { userId: user.id } })).toEqual(recoveries);
    expect(await db.contactLedgerEntry.findMany({ where: { userId: user.id }, orderBy: { sequence: "asc" } })).toEqual(ledger);
    expect(await db.contactSettlement.findMany({ where: { userId: user.id } })).toEqual(receipts);
    expect((await db.movement.findUniqueOrThrow({ where: { id: expense.id } })).type).toBe("credit_expense");
    expect(await db.movement.count({ where: { userId: user.id, type: "income" } })).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(`${surface}-result.png`), fullPage: true });
  } finally { await db.$disconnect(); }
});
