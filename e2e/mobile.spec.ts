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
    for (const width of [320, 390, 767, 768, 840, 1023, 1024, 1280]) {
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
      if (width >= 390) expect(layout.overflow, context).toBeLessThanOrEqual(1);
      if (width < 1024) {
        const header = await page.locator(".a-toolbar").boundingBox();
        const brand = await page.locator(".a-toolbar-brand").boundingBox();
        const notices = await page.getByRole("link", { name: "Avisos" }).boundingBox();
        const theme = await page.locator(".theme-control").boundingBox();
        expect(header, context).not.toBeNull();
        expect(brand, context).not.toBeNull();
        expect(notices, context).not.toBeNull();
        expect(theme, context).not.toBeNull();
        expect(header!.height, context).toBeLessThanOrEqual(70);
        for (const control of [brand!, notices!, theme!]) {
          expect(Math.abs(control.y + control.height / 2 - (header!.y + header!.height / 2)), context).toBeLessThanOrEqual(1);
          expect(control.x, context).toBeGreaterThanOrEqual(0);
          expect(control.x + control.width, context).toBeLessThanOrEqual(width);
        }
        expect(brand!.x + brand!.width, context).toBeLessThanOrEqual(notices!.x);
        expect(notices!.x + notices!.width, context).toBeLessThanOrEqual(theme!.x);
        const paddingTop = await page.locator("main.app-surface").evaluate(node => parseFloat(getComputedStyle(node).paddingTop));
        expect(paddingTop, context).toBeGreaterThanOrEqual(header!.height);
        if (path === "/") {
          const settings = await page.getByRole("button", { name: "Personalizar" }).boundingBox();
          expect(settings, context).not.toBeNull();
          expect(settings!.y, context).toBeGreaterThanOrEqual(header!.y + header!.height);
        }
        expect(layout.width, context).toBeCloseTo(width);
        expect(layout.bottom, context).toBeCloseTo(844);
        expect(layout.y, context).toBeGreaterThan(700);
        expect(layout.marginLeft, context).toBe(0);
        const action = await page.getByRole("link", { name: "Registrar movimiento" }).boundingBox();
        expect(action, context).not.toBeNull();
        if (width < 700) {
          expect(Math.abs(action!.y + action!.height / 2 - (header!.y + header!.height / 2)), context).toBeLessThanOrEqual(1);
          expect(theme!.x + theme!.width, context).toBeLessThanOrEqual(action!.x);
          expect(action!.x + action!.width, context).toBeLessThanOrEqual(width);
        } else {
          expect(action!.y + action!.height, context).toBeLessThanOrEqual(layout.y);
        }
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
