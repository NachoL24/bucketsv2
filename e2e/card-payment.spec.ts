import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "argon2";
import { randomUUID } from "node:crypto";

for (const surface of ["web", "mobile"] as const) test(`${surface}: one reviewed payment, cancellation, lost response, recovery and reversal`, async ({ page, request }, info) => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.port !== "5432" || url.pathname !== "/buckets_test") throw new Error("Isolated buckets_test database required");
  const db = new PrismaClient();
  try {
    // This isolated DB is shared with repeated local QA runs; reset only auth throttles.
    await db.authRateLimit.deleteMany();
    const password = "synthetic-card-payment-password";
    const user = await db.user.create({ data: { email: `card-${randomUUID()}@test.invalid`, passwordHash: await hash(password), fxRateUsdArs: "1650" } });
    const bank = await db.account.create({ data: { userId: user.id, name: "Galicia sintética", type: "bank", currency: "ARS" } });
    const usd = await db.account.create({ data: { userId: user.id, name: "USD sintéticos", type: "bank", currency: "USD" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Reserva Visa sintética", currency: "ARS" } });
    const card = await db.account.create({ data: { userId: user.id, name: "Visa sintética", type: "credit_card", currency: "ARS", paymentBucketId: bucket.id } });
    await db.bucketPeriod.createMany({ data: [
      { bucketId: bucket.id, sourceCurrency: "ARS", allocated: "692412.936", periodStart: new Date("2026-11-01") },
      { bucketId: bucket.id, sourceCurrency: "USD", allocated: "329.8638", periodStart: new Date("2026-11-01") },
    ] });
    await db.movement.createMany({ data: [
      { userId: user.id, occurredAt: new Date(), type: "income", accountToId: bank.id, amountTo: "1500000", currencyTo: "ARS" },
      { userId: user.id, occurredAt: new Date(), type: "income", accountToId: usd.id, amountTo: "1000", currencyTo: "USD" },
      { userId: user.id, occurredAt: new Date(), type: "credit_expense", accountToId: card.id, amountTo: "1236891.35", currencyTo: "ARS", bucketDelta: "0" },
      // An unrelated exchange must remain unselected, even if it is recent.
      { userId: user.id, occurredAt: new Date(), type: "exchange", accountFromId: usd.id, accountToId: bank.id, amountFrom: "250", amountTo: "400000", currencyFrom: "USD", currencyTo: "ARS", description: "Expensas sintéticas" },
    ] });
    const auth = await request.post("/api/mobile/auth/login", { data: { email: user.email, password } });
    expect(auth.ok()).toBe(true); const session = await auth.json();
    const overview = async () => {
      const response = await request.get("/api/mobile/overview", { headers: { Authorization: `Bearer ${session.accessToken}` } });
      expect(response.ok()).toBe(true); return response.json();
    };
    const before = await overview();
    if (surface === "web") {
      await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/login");
      await page.getByPlaceholder("Email").fill(user.email); await page.getByPlaceholder("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click(); await page.waitForURL("**/");
      await page.goto("/movimientos/nuevo?type=credit_payment");
    } else {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(data => sessionStorage.setItem("synthetic-card-payment", JSON.stringify(data)), { userId: user.id, accessToken: session.accessToken });
      await page.goto("http://127.0.0.1:3140");
    }
    async function fill() {
      await page.getByLabel("Tarjeta", { exact: true }).selectOption(card.id);
      await page.getByLabel("Cuenta del pago").selectOption(bank.id);
      await page.getByLabel("Importe (ARS)").fill("1236891,35");
      await page.getByLabel("Fecha del pago").fill("2026-11-13");
    }
    await fill();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`${surface}-edit.png`), fullPage: true });
    await page.getByText("Vincular un cambio ya registrado (opcional)", { exact: true }).click();
    await expect(page.getByLabel("Cambio registrado", { exact: true })).toHaveValue("");
    await page.getByRole("button", { name: "Revisar pago", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Revisar pago", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Volver a editar", exact: true }).click();
    await expect(page.getByLabel("Tarjeta", { exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Revisar pago", exact: true }).click();
    const preview = page.getByRole("region", { name: "Vista previa del pago" });
    await expect(preview).toContainText("544.478,4140"); await expect(preview).toContainText("329,8638");
    await expect(preview).toContainText("Después: ARS 0,0000");
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    expect(await db.movement.count({ where: { userId: user.id, source: "card_payment" } })).toBe(0);
    await page.getByRole("button", { name: "Pago de tarjeta", exact: true }).click();
    await fill(); await page.getByRole("button", { name: "Revisar pago", exact: true }).click();
    await expect(page.getByRole("button", { name: "Confirmar y registrar pago", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancelar", exact: true }).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`${surface}-preview.png`), fullPage: true });
    let drop = true; const keys: string[] = [];
    await page.route("**/api/features", async route => {
      const data = route.request().postDataJSON();
      if (data.operation !== "cardPaymentApply") return route.continue();
      keys.push(data.input.clientMutationId); const response = await route.fetch();
      if (drop) { drop = false; return route.abort("failed"); } await route.fulfill({ response });
    });
    await page.getByRole("button", { name: "Confirmar y registrar pago" }).click();
    await expect(page.getByRole("button", { name: "Recuperar resultado del pago" })).toBeVisible();
    await page.reload();
    const recover = page.getByRole("button", { name: "Recuperar resultado del pago" });
    await expect(recover).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${surface}-recovery.png`), fullPage: true });
    await expect(recover).toBeVisible();
    await recover.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(page.getByRole("status").filter({ hasText: "Pago y ajustes registrados." })).toBeVisible();
    expect(new Set(keys).size).toBe(1);
    expect(await db.movement.count({ where: { userId: user.id, type: "credit_payment" } })).toBe(1);
    expect(await db.movement.count({ where: { userId: user.id, type: "exchange" } })).toBe(1);
    expect(await db.fxAllocation.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.movement.count({ where: { userId: user.id, type: "income" } })).toBe(2);
    const after = await overview();
    expect(after.buckets.find((b: { id: string }) => b.id === bucket.id)).toMatchObject({ firm: "0", reserves: { USD: "0" } });
    expect(after.accounts.find((a: { id: string }) => a.id === card.id).balance).toBe("0");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`${surface}-result.png`), fullPage: true });
    await page.getByRole("button", { name: "Revertir pago", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar reversión" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Pago revertido." })).toBeVisible();
    const reversed = await overview();
    expect(reversed.accounts).toEqual(before.accounts); expect(reversed.buckets).toEqual(before.buckets); expect(reversed.toAssign).toEqual(before.toAssign);
    await page.getByRole("button", { name: "Volver a movimientos", exact: true }).click();
    await page.getByRole("button", { name: "Pago de tarjeta", exact: true }).click();
    await fill(); await page.getByLabel("Importe (ARS)").fill("2000000");
    await page.getByRole("button", { name: "Revisar pago", exact: true }).click();
    await expect(page.getByText(/El saldo registrado de la cuenta no alcanza/)).toBeVisible();
    await expect(page.getByText(/Faltante presupuestario/)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`${surface}-shortfall.png`), fullPage: true });
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    expect(await db.movement.count({ where: { userId: user.id, source: "card_payment", type: "credit_payment" } })).toBe(1);
  } finally { await db.$disconnect(); }
});
