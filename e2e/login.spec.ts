import { test, expect } from "@playwright/test";

test("la página de login renderiza el formulario", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
  await expect(page.getByPlaceholder("Email")).toBeVisible();
  await expect(page.getByPlaceholder("Password")).toBeVisible();
});

test("el servidor de pruebas habilita el formulario de registro", async ({ page }) => {
  await page.goto("/signup");
  await expect(page.getByRole("button", { name: "Crear cuenta" })).toBeVisible();
});
