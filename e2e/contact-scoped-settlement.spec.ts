import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "argon2";
import { randomUUID } from "node:crypto";
const password = "synthetic-scoped-password";
async function fixture() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55439" || url.pathname !== "/buckets_test") throw new Error("Isolated QA DB required");
  const db = new PrismaClient();
  const user = await db.user.create({ data: { email: `scoped-${randomUUID()}@test.invalid`, passwordHash: await hash(password) } });
  const contact = await db.contact.create({ data: { userId: user.id, name: "Cami sintética", normalizedName: "cami sintetica" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Galicia sintética", type: "bank", currency: "ARS" } });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Supermercado sintético", currency: "ARS" } });
  for (const amount of [2200, 4080, 3200, 2320, 1400, 3200, 21500, 1500, 5850, 4480, 7250]) {
    const m = await db.movement.create({ data: { userId: user.id, type: "expense", accountFromId: bank.id, amountFrom: String(amount * 2), currencyFrom: "ARS", occurredAt: new Date(), bucketId: bucket.id, bucketDelta: String(-amount), aRecuperar: String(amount), sharedWith: contact.name, description: `Gasto sintético ${amount}` } });
    await db.contactLedgerEntry.create({ data: { userId: user.id, contactId: contact.id, currency: "ARS", amount: String(amount), kind: "expense_credit", sourceMovementId: m.id, description: m.description } });
    await db.recovery.create({ data: { userId: user.id, movementId: m.id, currency: "ARS", amount: String(amount) } });
  }
  const paid = await db.movement.create({ data: { userId: user.id, type: "contact_expense", occurredAt: new Date(), bucketId: bucket.id, bucketDelta: "-6386.4", description: "Verdulería sintética" } });
  await db.contactLedgerEntry.create({ data: { userId: user.id, contactId: contact.id, currency: "ARS", amount: "-6386.4", kind: "expense_debt", sourceMovementId: paid.id, description: paid.description } });
  await db.contactLedgerEntry.createMany({ data: ["18000", "18000", "-18000", "-18000"].map((amount, index) => ({ userId: user.id, contactId: contact.id, currency: "ARS" as const, amount, description: `Ajuste manual histórico ${index + 1}` })) });
  const manual = await db.contactLedgerEntry.findMany({ where: { userId: user.id, kind: "adjustment" }, orderBy: { id: "asc" } });
  return { db, user, bank, contact, manual };
}
for (const surface of ["web", "native"] as const) test(`${surface}: selected settlement, failed response retry and excluded history`, async ({ page, request }, info) => {
  const f = await fixture();
  try {
    if (surface === "web") {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto("/login");
      await page.getByPlaceholder("Email").fill(f.user.email);
      await page.getByPlaceholder("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await page.waitForURL("**/");
      await page.goto(`/cuenta-corriente?contactId=${f.contact.id}`);
    } else {
      await page.setViewportSize({ width: 390, height: 844 });
      const auth = await request.post("/api/mobile/auth/login", { data: { email: f.user.email, password } });
      expect(auth.ok()).toBe(true);
      const session = await auth.json();
      await page.addInitScript((data) => sessionStorage.setItem("synthetic-contact-fixture", JSON.stringify(data)), { accessToken: session.accessToken });
      await page.goto(`http://127.0.0.1:3140/?contactId=${f.contact.id}`);
    }
    const panel = page.locator("details").filter({ has: page.getByText("Liquidar gastos identificados", { exact: true }) });
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Seleccionar todos los recuperos de ARS" }).click();
    await panel.getByLabel(/Verdulería sintética/).check();
    await expect(panel.getByRole("status")).toContainText("50.593,60");
    await expect(page.getByRole("region", { name: "Ajustes manuales fuera de la selección" })).toContainText("Ajuste manual histórico 4");
    const reason = panel.getByLabel("Motivo de la liquidación seleccionada");
    await expect(reason).toHaveAttribute("required", "");
    await panel.locator("summary").click();
    expect(await f.db.contactSettlement.count({ where: { userId: f.user.id } })).toBe(0);
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Usar neto seleccionado" }).click();
    await panel.getByLabel("Cuenta del cobro seleccionado").selectOption(f.bank.id);
    await reason.fill("Cobro neto sintético; históricos excluidos");
    await panel.getByLabel(/Confirmo la compensación seleccionada/).check();
    await panel.screenshot({ path: info.outputPath(`${surface}-selection.png`) });
    const confirm = panel.getByRole("button", { name: "Confirmar liquidación seleccionada" });
    await panel.getByLabel("Importe recibido por los gastos seleccionados").fill("50594");
    await confirm.click();
    await expect(page.getByRole("alert").filter({ hasText: "Importe fuera" })).toBeVisible();
    expect(await f.db.contactSettlement.count({ where: { userId: f.user.id } })).toBe(0);
    await panel.getByLabel("Importe recibido por los gastos seleccionados").fill("50593.60");
    let dropResponse = true;
    const requests: string[] = [];
    await page.route("**/api/features", async (route) => {
      const data = route.request().postDataJSON();
      if (data.operation !== "contactsSettle") return route.continue();
      requests.push(data.input.clientMutationId);
      // Simulate an uncertain response: the real server executes, only its reply is lost.
      const response = await route.fetch();
      if (dropResponse) { dropResponse = false; return route.abort("failed"); }
      await route.fulfill({ response });
    });
    await confirm.click();
    await expect(page.getByRole("alert").filter({ hasText: /fetch|Failed|Network/i })).toBeVisible();
    expect(await f.db.contactSettlement.count({ where: { userId: f.user.id } })).toBe(1);
    await confirm.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(page.getByText(/Sólo gastos seleccionados · compensación/)).toBeVisible();
    expect(new Set(requests).size).toBe(1);
    expect(await f.db.contactSettlement.count({ where: { userId: f.user.id } })).toBe(1);
    expect(await f.db.recovery.count({ where: { userId: f.user.id, status: "open" } })).toBe(0);
    expect((await f.db.movement.aggregate({ where: { userId: f.user.id, type: "income" }, _sum: { amountTo: true } }))._sum.amountTo?.toString()).toBe("50593.6");
    expect(await f.db.contactLedgerEntry.findMany({ where: { id: { in: f.manual.map((e) => e.id) } }, orderBy: { id: "asc" } })).toEqual(f.manual);
    await expect(page.getByText(/ARS · te debe.*36.000,00.*le debés.*36.000,00.*neto.*0,00/)).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${surface}-result.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally { await f.db.$disconnect(); }
});
