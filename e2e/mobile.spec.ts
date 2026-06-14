import { test, expect } from "@playwright/test";

// Regresión: el dashboard no debe desbordar horizontalmente en pantallas de celular
// (la barra de nav superaba el ancho del viewport). Mide scrollWidth vs clientWidth.
test("el dashboard no desborda horizontal en mobile", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });

  const email = `mob-${Date.now()}@buckets.app`;
  const password = "supersecret123";

  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();

  for (const path of ["/", "/cuentas", "/buckets", "/movimientos"]) {
    await page.goto(path);
    await expect(page.getByRole("navigation")).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `desborde horizontal en ${path}`).toBeLessThanOrEqual(1);
  }
});
