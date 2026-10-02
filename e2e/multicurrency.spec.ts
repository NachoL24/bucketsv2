import { test, expect } from "@playwright/test";

// Flujo cross-moneda: reservar dólares para un sobre de pesos, verificar que
// "Para asignar USD" baja y "Para asignar ARS" queda en 0 (sin rojo),
// y convertir parte para que entren pesos reales.
test("flujo de sobres cross-moneda: reservar → convertir", async ({ page }) => {
  test.setTimeout(90_000);
  const email = `e2e-mc-${Date.now()}@buckets.app`;
  const password = "supersecret123";

  // ─── signup + login ───────────────────────────────────────────────────────
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();

  // ─── Cuenta USD: Walbit (wallet, USD, saldo inicial 2000) ─────────────────
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Walbit");
  await page.getByLabel("Tipo").selectOption("wallet");
  await page.getByLabel("Moneda").selectOption("USD");
  await page.getByLabel("Saldo inicial (opcional)").fill("2000");
  const walbitResp = page.waitForResponse((r) => r.url().includes("account.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await walbitResp;
  await expect(page.getByText("Walbit")).toBeVisible();

  // ─── Cuenta ARS: Galicia (bank, ARS, sin saldo inicial) ──────────────────
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Galicia");
  // Tipo = bank (ya es el default), Moneda = ARS (ya es el default)
  const galiciaResp = page.waitForResponse((r) => r.url().includes("account.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await galiciaResp;
  await expect(page.getByText("Galicia")).toBeVisible();

  // ─── Bucket ARS: Comida ───────────────────────────────────────────────────
  await page.goto("/buckets");
  await page.getByRole("button", { name: "Nuevo bucket" }).click();
  await page.getByLabel("Nombre").fill("Comida");
  await page.getByLabel("Moneda").selectOption("ARS");
  const bucketResp = page.waitForResponse((r) => r.url().includes("bucket.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await bucketResp;

  // Navegar al detalle de Comida
  await page.getByText("Comida").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const detailUrl = page.url();

  // ─── Fondear Comida con US$415 @ 1205 (cross-currency) ───────────────────
  // Seleccionar moneda USD para fondear
  await page.getByLabel("¿Con qué moneda fondeás?").selectOption("USD");
  await page.getByLabel("Fondear este mes").fill("415");
  // La cotización: "Cotización (1 USD = ? ARS)"
  await page.getByLabel(/Cotización \(1 USD = \? ARS\)/).fill("1205");
  const fundResp = page.waitForResponse((r) => r.url().includes("bucket.fund"));
  await page.getByRole("button", { name: "Fondear" }).click();
  await fundResp;

  // ─── Dashboard: Para asignar USD = 1585, ARS = 0, ARS no es rojo ─────────
  await page.goto("/");
  // Esperar que cargue la sección de cuentas
  await expect(page.getByText(/Disponible · USD/)).toBeVisible();

  // Para asignar USD debe ser US$ 1.585,00 (2000 - 415 reservados)
  const usdCard = page.locator("text=Disponible · USD").locator("..").locator("..");
  await expect(usdCard.getByText("US$ 1.585,00")).toBeVisible();

  // Para asignar ARS debe ser $ 0,00 (sin rojo)
  const arsCard = page.locator("text=Disponible · ARS").locator("..").locator("..");
  // El valor ARS no debe ser negativo/rojo
  const arsAmount = arsCard.locator(".text-red-600");
  await expect(arsAmount).toHaveCount(0);
  // Y el monto es $ 0,00 — puede aparecer dos veces (disponible total y para asignar), .first() es suficiente
  await expect(arsCard.getByText("$ 0,00").first()).toBeVisible();

  // ─── Convertir US$400 @ 1250 ─────────────────────────────────────────────
  await page.goto(detailUrl);
  // Esperar que aparezca el botón Convertir (solo visible en multi-currency)
  await expect(page.getByRole("button", { name: "Convertir" })).toBeVisible();
  await page.getByRole("button", { name: "Convertir" }).click();

  // Dialog "Convertir reserva"
  await expect(page.getByRole("heading", { name: "Convertir reserva" })).toBeVisible();

  // Moneda de origen: ya debería estar en USD (único disponible)
  // Monto: label dinámico "Monto (USD)"
  await page.getByLabel(/Monto \(USD\)/).fill("400");
  // Cotización real: label dinámico "Cotización real (1 USD = ? ARS)"
  await page.getByLabel(/Cotización real \(1 USD = \? ARS\)/).fill("1250");
  // Cuenta de origen: Walbit (USD) — select con label "Cuenta de origen (USD)"
  await page.getByLabel(/Cuenta de origen \(USD\)/).selectOption({ label: "Walbit" });
  // Cuenta de destino: Galicia (ARS) — select con label "Cuenta de destino (ARS)"
  await page.getByLabel(/Cuenta de destino \(ARS\)/).selectOption({ label: "Galicia" });

  const convertResp = page.waitForResponse((r) => r.url().includes("bucket.convert"));
  // El submit button dentro del dialog tiene texto "Convertir"
  await page.getByRole("dialog").getByRole("button", { name: "Convertir" }).click();
  await convertResp;

  // ─── Verificar que Galicia tiene $ 500.000,00 ────────────────────────────
  // 400 USD * 1250 = 500.000 ARS
  await page.goto("/cuentas");
  await expect(page.getByText("$ 500.000,00")).toBeVisible();
});
