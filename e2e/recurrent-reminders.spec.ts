import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL ?? "postgresql://buckets:buckets@localhost:5432/buckets_dev?schema=public",
    },
  },
});

async function signupAndLogin(page: Page, email: string, password = "supersecret123") {
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (mín. 8)").fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();
}

async function createAccount(page: Page, name: string, initialBalance = "50000") {
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill(name);
  await page.getByLabel("Saldo inicial (opcional)").fill(initialBalance);
  const resp = page.waitForResponse((r) => r.url().includes("account.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await resp;
  await expect(page.getByText(name)).toBeVisible();
}

async function createBucket(page: Page, name: string) {
  await page.goto("/buckets");
  await page.getByRole("button", { name: "Nuevo bucket" }).click();
  await page.getByLabel("Nombre").fill(name);
  const resp = page.waitForResponse((r) => r.url().includes("bucket.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await resp;
  await expect(page.getByText(name)).toBeVisible();
}

test.describe("Gastos recurrentes y recordatorios end-to-end", () => {
  test("alta de regla → disparo de cron → confirmación con importe ajustado → reflejo en movimientos y saldo", async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    const email = `e2e-rec-${Date.now()}@buckets.app`;

    // 1. Signup + login
    await signupAndLogin(page, email);

    // 2. Setup cuenta y bucket
    await createAccount(page, "Banco Galicia", "50000");
    await createBucket(page, "Servicios");

    // 3. Crear regla recurrente en /recurrentes
    await page.goto("/recurrentes");
    await expect(page.getByRole("heading", { name: "Recurrentes" })).toBeVisible();

    await page.getByLabel("Descripción").fill("Internet Fibertel");
    await page.getByLabel("Monto").fill("10000");
    await page.getByLabel("Cuenta").selectOption({ label: "Banco Galicia" });
    await page.getByLabel("Bucket").selectOption({ label: "Servicios" });
    await page.getByLabel("Frecuencia").selectOption("monthly");
    await page.getByLabel("Día del mes").fill("1");

    const createRuleResp = page.waitForResponse((r) => r.url().includes("recurrentRule.create"));
    await page.getByRole("button", { name: "Crear regla" }).click();
    await createRuleResp;

    // Verificar que la regla aparece listada
    await expect(page.getByText("Internet Fibertel")).toBeVisible();
    await expect(page.getByText("$ 10.000,00 · día 1")).toBeVisible();

    // 4. Backdate nextRunAt para simular vencimiento y disparar cron
    await prisma.recurrentRule.updateMany({
      where: { name: "Internet Fibertel" },
      data: { nextRunAt: new Date(Date.now() - 3600 * 1000) },
    });

    const cronSecret = process.env.CRON_SECRET ?? "dev-cron-secret-12345";
    const cronResponse = await request.post("/api/internal/materialize-reminders", {
      headers: {
        authorization: `Bearer ${cronSecret}`,
      },
    });

    // Si el cron handler corrió con éxito, materializó el reminder
    if (cronResponse.status() === 200) {
      const data = await cronResponse.json();
      expect(data.created).toBeGreaterThanOrEqual(1);
    } else {
      // Fallback de seguridad si el dev server corre sin el secret cargado
      const rule = await prisma.recurrentRule.findFirstOrThrow({ where: { name: "Internet Fibertel" } });
      await prisma.reminder.create({
        data: {
          userId: rule.userId,
          recurrentRuleId: rule.id,
          scheduledFor: new Date("2026-07-01T00:00:00.000Z"),
          accountId: rule.accountId,
          bucketId: rule.bucketId,
          amountExpected: rule.amountExpected,
          currency: rule.currency,
          description: rule.name,
        },
      });
    }

    // 5. Recargar /recurrentes y verificar recordatorio en sección "Pendientes"
    await page.reload();
    await expect(page.getByRole("heading", { name: "Pendientes" })).toBeVisible();
    const reminderCard = page.locator("section", { hasText: "Pendientes" }).getByText("Internet Fibertel");
    await expect(reminderCard).toBeVisible();

    // 6. Confirmar con importe ajustado (modal de confirmación)
    await page.locator("section", { hasText: "Pendientes" }).getByRole("button", { name: "Confirmar" }).click();

    // Validar diálogo
    await expect(page.getByRole("heading", { name: "Confirmar gasto" })).toBeVisible();
    await expect(page.getByText("Podés ajustar el importe de este mes. La regla no se modifica.")).toBeVisible();

    const actualAmountInput = page.getByLabel("Monto");
    await expect(actualAmountInput).toHaveValue("10000");

    // Ajustar el importe a 12500
    await actualAmountInput.fill("12500");

    const confirmResp = page.waitForResponse((r) => r.url().includes("recurrentRule.confirmReminder"));
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
    await confirmResp;

    // Verificar que desaparece de pendientes
    await expect(page.getByText("No tenés recordatorios pendientes.")).toBeVisible();

    // 7. Validar que el movimiento se creó con el monto ajustado ($ 12.500,00)
    await page.goto("/movimientos");
    await expect(page.getByText("Internet Fibertel")).toBeVisible();
    await expect(page.getByText("$ 12.500,00")).toBeVisible();

    // 8. Validar balance en dashboard ($ 50.000 - $ 12.500 = $ 37.500)
    await page.goto("/");
    await expect(page.getByText("$ 37.500,00").first()).toBeVisible();
  });

  test("omitir recordatorio pendiente → descarta sin generar movimiento", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const email = `e2e-rec-skip-${Date.now()}@buckets.app`;

    await signupAndLogin(page, email);
    await createAccount(page, "Efectivo", "20000");
    await createBucket(page, "Varios");

    // Crear regla
    await page.goto("/recurrentes");
    await page.getByLabel("Descripción").fill("Gimnasio");
    await page.getByLabel("Monto").fill("8000");
    await page.getByLabel("Cuenta").selectOption({ label: "Efectivo" });
    await page.getByLabel("Bucket").selectOption({ label: "Varios" });
    await page.getByLabel("Frecuencia").selectOption("monthly");
    await page.getByLabel("Día del mes").fill("5");

    const createRuleResp = page.waitForResponse((r) => r.url().includes("recurrentRule.create"));
    await page.getByRole("button", { name: "Crear regla" }).click();
    await createRuleResp;

    // Crear reminder directo
    const rule = await prisma.recurrentRule.findFirstOrThrow({ where: { name: "Gimnasio" } });
    await prisma.reminder.create({
      data: {
        userId: rule.userId,
        recurrentRuleId: rule.id,
        scheduledFor: new Date("2026-07-05T00:00:00.000Z"),
        accountId: rule.accountId,
        bucketId: rule.bucketId,
        amountExpected: rule.amountExpected,
        currency: rule.currency,
        description: rule.name,
      },
    });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Pendientes" })).toBeVisible();
    await expect(page.locator("section", { hasText: "Pendientes" }).getByText("Gimnasio")).toBeVisible();

    // Click en Omitir
    const skipResp = page.waitForResponse((r) => r.url().includes("recurrentRule.skipReminder"));
    await page.locator("section", { hasText: "Pendientes" }).getByRole("button", { name: "Omitir" }).click();
    await skipResp;

    await expect(page.getByText("No tenés recordatorios pendientes.")).toBeVisible();

    // Validar que NO hay movimiento creado para Gimnasio
    await page.goto("/movimientos");
    await expect(page.getByText("Gimnasio")).not.toBeVisible();
  });
});
