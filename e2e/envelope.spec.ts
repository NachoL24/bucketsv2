import { test, expect } from "@playwright/test";

// Flujo de sobres end-to-end: registro, cuenta, ingreso, bucket, fondeo, gasto,
// y el detalle del bucket reflejando disponible + grilla. Corre contra dev
// (webServer = next dev -> buckets_dev). Email único por corrida.
test("flujo de sobres: ingreso → fondear → gastar → disponible/grilla", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const email = `e2e-${Date.now()}@buckets.app`;
  const password = "supersecret123";

  // signup + login
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();

  // cuenta bank ARS
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Galicia");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Galicia")).toBeVisible();

  // ingreso $10000
  await page.goto("/movimientos");
  await page.getByLabel("Tipo").selectOption("income");
  const dest = page.getByLabel("Cuenta destino");
  await dest.selectOption({ label: "Galicia (ARS)" });
  await expect(dest).toHaveValue(/.+/);
  await page.getByLabel("Monto").fill("10000");
  const incResp = page.waitForResponse((r) => r.url().includes("movement.create"));
  await page.getByRole("button", { name: "Cargar movimiento" }).click();
  await incResp;

  // bucket "Super"
  await page.goto("/buckets");
  await page.getByRole("button", { name: "Nuevo bucket" }).click();
  await page.getByLabel("Nombre").fill("Super");
  await page.getByRole("button", { name: "Crear" }).click();
  await page.getByText("Super").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const detailUrl = page.url();

  // fondear $3000
  await page.getByLabel("Fondear este mes").fill("3000");
  const fundResp = page.waitForResponse((r) => r.url().includes("bucket.fund"));
  await page.getByRole("button", { name: "Fondear" }).click();
  await fundResp;

  // gasto $500 desde Super
  await page.goto("/movimientos");
  await page.getByLabel("Tipo").selectOption("expense");
  const origen = page.getByLabel("Cuenta origen");
  await origen.selectOption({ label: "Galicia (ARS)" });
  await expect(origen).toHaveValue(/.+/);
  const bucketSel = page.getByLabel("Bucket (opcional)");
  await bucketSel.selectOption({ label: "Super (ARS)" });
  await expect(bucketSel).toHaveValue(/.+/);
  await page.getByLabel("Monto").fill("500");
  const expResp = page.waitForResponse((r) => r.url().includes("movement.create"));
  await page.getByRole("button", { name: "Cargar movimiento" }).click();
  expect(await (await expResp).text()).toContain('"type":"expense"');

  // detalle: disponible 2500 y grilla con asignado 3000 / gastado 500
  await page.goto(detailUrl);
  await expect(page.getByText("$ 2.500,00").first()).toBeVisible();
  await expect(page.getByText("$ 3.000,00").first()).toBeVisible();
  await expect(page.getByText("$ 500,00").first()).toBeVisible();

  // dashboard: Para asignar visible
  await page.goto("/");
  await expect(page.getByText(/Para asignar/).first()).toBeVisible();
});
