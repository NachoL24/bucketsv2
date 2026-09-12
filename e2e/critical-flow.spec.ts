import { test, expect } from "@playwright/test";

// Flujo crítico end-to-end de Hito 1: registro, login, alta de cuenta y tarjeta,
// bucket categoría, gasto con tarjeta, y el dashboard reflejando la deuda.
// Corre contra el entorno dev (webServer = next dev -> buckets_dev). Email único
// por corrida para no chocar.
test("flujo crítico: signup → cuenta → tarjeta → gasto con tarjeta → dashboard", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const email = `e2e-${Date.now()}@buckets.app`;
  const password = "supersecret123";

  // signup
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");

  // login
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL("**/", { timeout: 15_000 });
  await expect(page.getByText("Resumen financiero", { exact: true })).toBeVisible();

  // cuenta banco ARS
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Galicia");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Galicia")).toBeVisible();

  // tarjeta de crédito (autocrea su bucket de pago)
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Visa");
  await page.getByLabel("Tipo").selectOption("credit_card");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Visa", { exact: true })).toBeVisible();

  // bucket categoría
  await page.goto("/buckets");
  await page.getByRole("button", { name: "Nuevo bucket" }).click();
  await page.getByLabel("Nombre").fill("Salidas");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Salidas")).toBeVisible();

  // gasto con tarjeta: tipo "Gasto" + elegir la tarjeta como cuenta ⇒ credit_expense por atrás
  await page.goto("/movimientos");
  await page.getByLabel("Tipo").selectOption("expense");
  const tarjeta = page.getByLabel("Cuenta");
  await tarjeta.selectOption({ label: "Visa (ARS)" });
  await expect(tarjeta).toHaveValue(/.+/); // espera el commit del estado en React
  const categoria = page.getByLabel("Categoría");
  await categoria.selectOption({ label: "Salidas (ARS)" });
  await expect(categoria).toHaveValue(/.+/);
  await page.getByLabel("Monto").fill("5000");
  const createResp = page.waitForResponse((r) =>
    r.url().includes("movement.create"),
  );
  await page.getByRole("button", { name: "Cargar movimiento" }).click();
  // Confirmamos que el movimiento se persistió (y no fue un error de validación)
  // ANTES de navegar, si no la query del dashboard corre carrera con el create.
  expect(await (await createResp).text()).toContain('"type":"credit_expense"');

  // dashboard: la deuda de la tarjeta refleja el gasto
  await page.goto("/");
  await expect(
    page.getByText(/Deuda de tarjetas:\s*\$\s*5\.000,00/),
  ).toBeVisible();
});
