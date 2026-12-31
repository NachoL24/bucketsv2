import { test, expect } from "@playwright/test";

// Regresión: el dashboard no debe desbordar horizontalmente en pantallas de celular
// (la barra de nav superaba el ancho del viewport). Mide scrollWidth vs clientWidth.
test("el dashboard no desborda horizontal en mobile", async ({ page }) => {
  test.setTimeout(120_000);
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
  await expect(page.getByRole("heading", { name: "Inicio", exact: true })).toBeVisible();

  // A foldable can cross the compact navigation breakpoint without a reload.
  // Check the same breakpoint on Home and on the other authenticated routes.
  for (const path of ["/", "/cuentas", "/buckets", "/historial", "/movimientos"]) {
    await page.goto(path);
    await expect(page.getByRole("navigation", { name: "Navegación principal" })).toBeVisible();
    if (path === "/") await expect(page.locator(".daily-summary")).toBeVisible();
    const shell = page.locator(".a-sidebar");
    for (const width of [390, 767, 768, 840, 1023, 1024, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const layout = await shell.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const main = document.querySelector("main.app-surface")!;
        return {
          x: box.x, y: box.y, width: box.width, bottom: box.bottom,
          marginLeft: parseFloat(getComputedStyle(main).marginLeft),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      const context = `${path} @ ${width}px`;
      expect(layout.x, context).toBeCloseTo(0);
      expect(layout.overflow, context).toBeLessThanOrEqual(1);
      if (width < 1024) {
        expect(layout.width, context).toBeCloseTo(width);
        expect(layout.bottom, context).toBeCloseTo(844);
        expect(layout.y, context).toBeGreaterThan(700);
        expect(layout.marginLeft, context).toBe(0);
        const action = await page.getByRole("link", { name: "Registrar movimiento" }).boundingBox();
        expect(action, context).not.toBeNull();
        expect(action!.y + action!.height, context).toBeLessThanOrEqual(layout.y);
        expect(action!.width, context).toBeCloseTo(action!.height);
      } else {
        expect(layout.width, context).toBeLessThan(250);
        expect(layout.y, context).toBeLessThan(100);
        expect(layout.marginLeft, context).toBeCloseTo(layout.width);
      }
    }
    await page.setViewportSize({ width: 840, height: 844 });
    await page.getByRole("button", { name: "Más", exact: true }).click();
    await expect(page.getByRole("region", { name: "Más opciones" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Registrar movimiento" })).toBeHidden();
    await page.getByRole("button", { name: "Más", exact: true }).click();
  }
});
