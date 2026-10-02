import { test, expect } from "@playwright/test";

// Fondeo de cuentas end-to-end: alta con saldo inicial → impacta balance y "Para
// asignar"; puesta a punto vía "Ajustar saldo" → corrige el balance. Corre contra
// dev (webServer = next dev -> buckets_dev). Email único por corrida.
test("fondeo de cuentas: saldo inicial → Para asignar → ajustar saldo", async ({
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

  // alta con saldo inicial $50.000
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill("Galicia");
  await page.getByLabel("Saldo inicial (opcional)").fill("50000");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Galicia")).toBeVisible();
  await expect(page.getByText("$ 50.000,00").first()).toBeVisible();

  // dashboard: "Para asignar" refleja los 50.000
  await page.goto("/");
  await expect(page.getByText(/Para asignar/).first()).toBeVisible();
  await expect(page.getByText("$ 50.000,00").first()).toBeVisible();

  // puesta a punto: el saldo real es $45.000
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Ajustar saldo" }).click();
  await page.getByLabel("Saldo real").fill("45000");
  const adjResp = page.waitForResponse((r) => r.url().includes("account.setBalance"));
  await page.getByRole("button", { name: "Ajustar" }).click();
  await adjResp;
  await expect(page.getByText("$ 45.000,00").first()).toBeVisible();
});
