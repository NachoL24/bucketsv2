import { test, expect, type Page } from "@playwright/test";

// ─── helpers ─────────────────────────────────────────────────────────────────

async function signupAndLogin(page: Page, email: string, password: string) {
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

async function createAccount(
  page: Page,
  opts: { name: string; type?: string; currency?: string; initialBalance?: string },
) {
  await page.getByRole("button", { name: "Nueva cuenta" }).click();
  await page.getByLabel("Nombre").fill(opts.name);
  if (opts.type) await page.getByLabel("Tipo").selectOption(opts.type);
  if (opts.currency) await page.getByLabel("Moneda").selectOption(opts.currency);
  if (opts.initialBalance)
    await page.getByLabel("Saldo inicial (opcional)").fill(opts.initialBalance);
  const resp = page.waitForResponse(
    (r) =>
      r.url().includes("account.create") || r.url().includes("account.createCreditCard"),
  );
  await page.getByRole("button", { name: "Crear" }).click();
  await resp;
  await expect(page.getByText(opts.name)).toBeVisible();
}

async function createBucket(page: Page, name: string, currency = "ARS") {
  await page.getByRole("button", { name: "Nuevo bucket" }).click();
  await page.getByLabel("Nombre").fill(name);
  await page.getByLabel("Moneda").selectOption(currency);
  const resp = page.waitForResponse((r) => r.url().includes("bucket.create"));
  await page.getByRole("button", { name: "Crear" }).click();
  await resp;
}

async function setDolarRef(page: Page, rate: string) {
  // Chip "Dólar ref: …" is a plain <button>
  await page.getByText(/Dólar ref:/).click();
  await page.getByLabel("Dólar de referencia").fill(rate);
  const resp = page.waitForResponse((r) => r.url().includes("user.setFxRate"));
  await page.getByRole("button", { name: "Guardar" }).click();
  await resp;
}

async function fundBucket(
  page: Page,
  bucketUrl: string,
  opts: { amount: string; sourceCurrency?: string; rate?: string },
) {
  await page.goto(bucketUrl);
  if (opts.sourceCurrency) {
    await page.getByLabel("¿Con qué moneda fondeás?").selectOption(opts.sourceCurrency);
  }
  await page.getByLabel("Fondear este mes").fill(opts.amount);
  if (opts.rate) {
    await page.getByLabel(/Cotización \(1 .* = \? .*\)/).fill(opts.rate);
  }
  const resp = page.waitForResponse((r) => r.url().includes("bucket.fund"));
  await page.getByRole("button", { name: "Fondear" }).click();
  await resp;
}

async function createExpenseWithCard(
  page: Page,
  opts: {
    cardLabel: string;
    bucketLabel: string;
    amount: string;
    myShare?: string;
    rate?: string;
  },
) {
  await page.goto("/movimientos");
  await page.getByLabel("Tipo").selectOption("expense");
  await page.getByLabel("Cuenta").selectOption({ label: opts.cardLabel });
  // Wait for React to re-render with "Categoría" (credit_card label)
  await page.getByLabel("Categoría").selectOption({ label: opts.bucketLabel });
  await page.getByLabel("Monto").fill(opts.amount);
  if (opts.myShare) {
    await page.getByLabel("Mi parte (opcional, si es compartido)").fill(opts.myShare);
  }
  if (opts.rate) {
    await page.getByLabel("Cotización (pesos por dólar)").fill(opts.rate);
  }
  const resp = page.waitForResponse((r) => r.url().includes("movement.create"));
  await page.getByRole("button", { name: "Cargar movimiento" }).click();
  await resp;
}

async function payCreditCard(
  page: Page,
  opts: { fromLabel: string; cardLabel: string; amount: string },
) {
  await page.goto("/movimientos");
  await page.getByLabel("Tipo").selectOption("credit_payment");
  await page.getByLabel("Pagás desde").selectOption({ label: opts.fromLabel });
  await page.getByLabel("Tarjeta").selectOption({ label: opts.cardLabel });
  await page.getByLabel("Monto").fill(opts.amount);
  const resp = page.waitForResponse((r) => r.url().includes("movement.create"));
  await page.getByRole("button", { name: "Cargar movimiento" }).click();
  await resp;
}

// Navega a /buckets y extrae el texto formateado del Para asignar de la moneda dada.
async function readParaAsignar(page: Page, currency: "ARS" | "USD") {
  await page.goto("/buckets");
  const card = page.locator(`text=Para asignar · ${currency}`).locator("..").locator("..");
  return card.locator("span.font-semibold").textContent();
}

// ─── Test 1: Mes completo ─────────────────────────────────────────────────────
//
// Números exactos (todos derivados del código):
//   reserveDelta = roundMoney(200000/1300) = 153.8462
//   display: formatCurrency("153.8462","USD") → "US$ 153,85"
//   firm @1350 = roundMoney(153.8462×1350) = 207692.37 → "$ 207.692,37"
//   excedente = 207692.37−200000 = 7692.37 → "$ 7.692,37"

test("mes completo: fondeo USD → gasto tarjeta ARS → slice → convertir → pagar → excedente", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `e2e-ph2-full-${Date.now()}@buckets.app`;
  await signupAndLogin(page, email, "supersecret123");

  // ─── Cuentas ───────────────────────────────────────────────────────────────
  await page.goto("/cuentas");
  await createAccount(page, { name: "Walbit", type: "wallet", currency: "USD", initialBalance: "1000" });
  await createAccount(page, { name: "Galicia", type: "bank", currency: "ARS" });
  await createAccount(page, { name: "Visa ARS", type: "credit_card", currency: "ARS" });

  // ─── Bucket Súper ARS ─────────────────────────────────────────────────────
  await page.goto("/buckets");
  await createBucket(page, "Súper", "ARS");

  // ─── Dólar ref 1300 ───────────────────────────────────────────────────────
  await setDolarRef(page, "1300");
  await expect(page.getByText(/Dólar ref:.*1300/)).toBeVisible();

  // ─── Navegar al detalle de Súper ──────────────────────────────────────────
  await page.getByText("Súper").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const superUrl = page.url();

  // ─── Fondear Súper con US$200 @1300 ──────────────────────────────────────
  await fundBucket(page, superUrl, { amount: "200", sourceCurrency: "USD", rate: "1300" });

  // ─── Para asignar antes del gasto ─────────────────────────────────────────
  // USD: 1000 (Walbit) − 200 (reservado para Súper) = 800 → "US$ 800,00"
  // ARS: 0 (Galicia sin ingreso) → "$ 0,00"
  const usdAntes = await readParaAsignar(page, "USD");
  const arsAntes = await readParaAsignar(page, "ARS");
  expect(usdAntes?.trim()).toBe("US$ 800,00");
  expect(arsAntes?.trim()).toBe("$ 0,00");

  // ─── Gasto $200.000 con Visa ARS contra Súper ─────────────────────────────
  // Tipo Gasto + cuenta credit_card → se envía como credit_expense.
  // La cotización viene del fxRateUsdArs del usuario (1300), no del form.
  await createExpenseWithCard(page, {
    cardLabel: "Visa ARS (ARS)",
    bucketLabel: "Súper (ARS)",
    amount: "200000",
  });

  // ─── Para asignar no cambió ────────────────────────────────────────────────
  // La marca reserve viaja igual en cat (−153.8462 USD) y pago (+153.8462 USD): neto 0.
  const usdDespues = await readParaAsignar(page, "USD");
  const arsDespues = await readParaAsignar(page, "ARS");
  expect(usdDespues?.trim()).toBe("US$ 800,00");
  expect(arsDespues?.trim()).toBe("$ 0,00");

  // ─── Navegar al bucket de pago: Pago Visa ARS ────────────────────────────
  await page.goto("/buckets");
  await page.getByText("Pago Visa ARS").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const pagoVisaUrl = page.url();

  // Slice visible: US$ 153,85 sin convertir (formatCurrency redondea 153.8462→153.85)
  await expect(page.getByText("US$ 153,85 sin convertir")).toBeVisible();

  // ─── Convertir slice a 1350 (Walbit → Galicia) ────────────────────────────
  await page.getByRole("button", { name: "Convertir" }).click();
  await expect(page.getByRole("heading", { name: /Convertir slice USD/ })).toBeVisible();

  // El monto viene pre-cargado ("153.8462"); la cotización pre-cargada es 1300.
  // Borramos y ponemos 1350. Cuentas origen/destino se auto-seleccionan.
  const rateInput = page.getByLabel(/Cotización \(1 USD = \? ARS\)/);
  await rateInput.clear();
  await rateInput.fill("1350");

  const convertResp = page.waitForResponse((r) => r.url().includes("bucket.convertPaymentSlice"));
  await page.getByRole("dialog").getByRole("button", { name: "Convertir" }).click();
  await convertResp;

  // ─── Verificar firme: 153.8462 × 1350 = 207692.37 ────────────────────────
  await page.goto(pagoVisaUrl);
  // "Firme: $ 207.692,37 · Deuda: $ 200.000,00" — párrafo en el panel.
  await expect(page.getByText(/Firme:.*207\.692,37.*Deuda:.*200\.000,00/)).toBeVisible();

  // ─── Pagar tarjeta $200.000 (Galicia → Visa ARS) ─────────────────────────
  await payCreditCard(page, {
    fromLabel: "Galicia (ARS)",
    cardLabel: "Visa ARS (ARS)",
    amount: "200000",
  });

  // ─── Sacar excedente: firme 207692.37 − deuda 0 = 7692.37 ────────────────
  await page.goto(pagoVisaUrl);
  // Botón "Sacar excedente ($ 7.692,37)"
  await expect(page.getByRole("button", { name: /Sacar excedente/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /7\.692,37/ })).toBeVisible();
  await page.getByRole("button", { name: /Sacar excedente/ }).click();

  await expect(page.getByRole("heading", { name: "Sacar excedente" })).toBeVisible();
  // Monto pre-cargado "7692.37"; simplemente confirmamos.
  const withdrawResp = page.waitForResponse((r) => r.url().includes("bucket.paymentWithdrawExcess"));
  await page.getByRole("dialog").getByRole("button", { name: "Sacar" }).click();
  await withdrawResp;

  // ─── Para asignar ARS sube en $7.692,37 ──────────────────────────────────
  // Galicia: 207692.37 − 200000 = 7692.37; pago.firm: 0; efecto ARS = 0.
  // toAssign ARS = 7692.37 − 0 − 0 = 7692.37
  const arsFinal = await readParaAsignar(page, "ARS");
  expect(arsFinal?.trim()).toBe("$ 7.692,37");
});

// ─── Test 2: Faltante ─────────────────────────────────────────────────────────
//
// Convertir a 1250: firm = roundMoney(153.8462×1250) = 192307.75
// Faltante = 200000 − 192307.75 = 7692.25
// Cubrir desde sobre "Ahorro" (fromBucketId != null) → ejercita esa rama.
// Ahorro fondeado con $50.000 ARS; tras cubrir: disponible = 50000 − 7692.25 = 42307.75.
// Tras el pago: firm 200000 − pago 200000 = 0; deuda 0.

test("faltante: conversión a cotización menor → cubrir faltante desde sobre explícito → pagar", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `e2e-ph2-falt-${Date.now()}@buckets.app`;
  await signupAndLogin(page, email, "supersecret123");

  // ─── Setup: Galicia con $100.000 iniciales para poder fondear Ahorro ──────
  await page.goto("/cuentas");
  await createAccount(page, { name: "Walbit", type: "wallet", currency: "USD", initialBalance: "1000" });
  await createAccount(page, { name: "Galicia", type: "bank", currency: "ARS", initialBalance: "100000" });
  await createAccount(page, { name: "Visa ARS", type: "credit_card", currency: "ARS" });

  await page.goto("/buckets");
  await createBucket(page, "Ahorro", "ARS");
  await createBucket(page, "Súper", "ARS");
  await setDolarRef(page, "1300");

  // ─── Fondear sobre Ahorro con $50.000 ARS ────────────────────────────────
  await page.getByText("Ahorro").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const ahorroUrl = page.url();
  await fundBucket(page, ahorroUrl, { amount: "50000" });

  // ─── Fondear sobre Súper con US$200 @1300 ────────────────────────────────
  await page.goto("/buckets");
  await page.getByText("Súper").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const superUrl = page.url();
  await fundBucket(page, superUrl, { amount: "200", sourceCurrency: "USD", rate: "1300" });

  // ─── Gasto $200.000 ───────────────────────────────────────────────────────
  await createExpenseWithCard(page, {
    cardLabel: "Visa ARS (ARS)",
    bucketLabel: "Súper (ARS)",
    amount: "200000",
  });

  // ─── Ir al bucket de pago ─────────────────────────────────────────────────
  await page.goto("/buckets");
  await page.getByText("Pago Visa ARS").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const pagoVisaUrl = page.url();

  await expect(page.getByText("US$ 153,85 sin convertir")).toBeVisible();

  // ─── Convertir a 1250 en vez de 1350 ─────────────────────────────────────
  await page.getByRole("button", { name: "Convertir" }).click();
  await expect(page.getByRole("heading", { name: /Convertir slice USD/ })).toBeVisible();

  const rateInput = page.getByLabel(/Cotización \(1 USD = \? ARS\)/);
  await rateInput.clear();
  await rateInput.fill("1250");

  const convertResp = page.waitForResponse((r) => r.url().includes("bucket.convertPaymentSlice"));
  await page.getByRole("dialog").getByRole("button", { name: "Convertir" }).click();
  await convertResp;

  // ─── Verificar faltante ───────────────────────────────────────────────────
  // firm = 153.8462 × 1250 = 192307.75 < deuda 200000 → faltante 7692.25
  await page.goto(pagoVisaUrl);
  await expect(page.getByText(/Firme:.*192\.307,75.*Deuda:.*200\.000,00/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Cubrir faltante/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /7\.692,25/ })).toBeVisible();

  // ─── Cubrir faltante desde sobre Ahorro (fromBucketId != null) ───────────
  // El dialog expone <select id="cov-src"> con label "Sobre de origen (vacío = Para asignar)".
  // Seleccionar Ahorro explícitamente ejercita la rama paymentCover con fromBucketId.
  await page.getByRole("button", { name: /Cubrir faltante/ }).click();
  await expect(page.getByRole("heading", { name: "Cubrir faltante" })).toBeVisible();
  await page.getByLabel("Sobre de origen (vacío = Para asignar)").selectOption({ label: "Ahorro" });
  const coverResp = page.waitForResponse((r) => r.url().includes("bucket.paymentCover"));
  await page.getByRole("dialog").getByRole("button", { name: "Cubrir" }).click();
  await coverResp;

  // ─── Verificar que firme = deuda = $200.000 ───────────────────────────────
  await page.goto(pagoVisaUrl);
  // Ya no debe haber Cubrir faltante (firm == debt) ni Sacar excedente (exceso = 0)
  await expect(page.getByText(/Firme:.*200\.000,00.*Deuda:.*200\.000,00/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Cubrir faltante/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Sacar excedente/ })).toHaveCount(0);

  // ─── Disponible de Ahorro bajó en el monto cubierto ──────────────────────
  // bucket_transfer (bucketFromId=ahorro): s.firm.minus(bucketDelta=7692.25)
  // disponible = 50000 + (−7692.25) = 42307.75
  await page.goto(ahorroUrl);
  await expect(page.getByText("$ 42.307,75")).toBeVisible();

  // ─── Pagar tarjeta OK (firm >= deuda) ────────────────────────────────────
  await payCreditCard(page, {
    fromLabel: "Galicia (ARS)",
    cardLabel: "Visa ARS (ARS)",
    amount: "200000",
  });

  // ─── Deuda de Visa ARS en 0 — anclado al panel de reserva de pago ────────
  // Tras el pago: firm 200000 − credit_payment 200000 = 0; deuda 200000 − 200000 = 0.
  // "Firme: $ 0,00 · Deuda: $ 0,00" aparece en el párrafo del panel de la reserva.
  await page.goto(pagoVisaUrl);
  await expect(page.getByText(/Firme:.*\$ 0,00.*Deuda:.*\$ 0,00/)).toBeVisible();
});

// ─── Test 3: Split ────────────────────────────────────────────────────────────
//
// Gasto $100.000 con Visa ARS, mi parte $60.000, sobre Súper ARS (firme).
// Súper disponible baja $60.000 (de 260.000 a 200.000).
// Para asignar ARS baja $40.000 (de 40.000 a 0).
// Pago Visa ARS: firm = 100.000 (60k mi parte + 40k split diff), deuda = 100.000.

test("gasto compartido: mi parte descuenta del sobre, la tarjeta debe el total", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `e2e-ph2-split-${Date.now()}@buckets.app`;
  await signupAndLogin(page, email, "supersecret123");

  // ─── Setup: solo ARS (sin USD) ────────────────────────────────────────────
  // Galicia ARS con $300.000 iniciales. Súper ARS fondeado con $260.000.
  // Para asignar ARS antes del gasto = 300000 − 260000 = 40000.
  await page.goto("/cuentas");
  await createAccount(page, {
    name: "Galicia",
    type: "bank",
    currency: "ARS",
    initialBalance: "300000",
  });
  await createAccount(page, { name: "Visa ARS", type: "credit_card", currency: "ARS" });

  // ─── Bucket Súper ARS ─────────────────────────────────────────────────────
  await page.goto("/buckets");
  await createBucket(page, "Súper", "ARS");

  // Navegar al detalle de Súper y fondear con ARS $260.000
  await page.getByText("Súper").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  const superUrl = page.url();

  // ARS es la moneda del bucket; la UI no muestra el selector de moneda (mono-moneda).
  await fundBucket(page, superUrl, { amount: "260000" });

  // Verificar disponible antes del gasto: $260.000,00
  await expect(page.getByText("$ 260.000,00").first()).toBeVisible();

  // ─── Para asignar ARS antes del gasto ────────────────────────────────────
  const arsAntes = await readParaAsignar(page, "ARS");
  expect(arsAntes?.trim()).toBe("$ 40.000,00");

  // ─── Gasto $100.000 con Visa ARS, mi parte $60.000 ───────────────────────
  await createExpenseWithCard(page, {
    cardLabel: "Visa ARS (ARS)",
    bucketLabel: "Súper (ARS)",
    amount: "100000",
    myShare: "60000",
  });

  // ─── Verificar disponible de Súper bajó $60.000 ──────────────────────────
  // available = 260000 (allocated) + firm (−60000) = 200000
  await page.goto(superUrl);
  await expect(page.getByText("$ 200.000,00").first()).toBeVisible();

  // ─── Verificar Para asignar ARS bajó $40.000 ─────────────────────────────
  // bucketEffects ARS = Súper (−60k) + Pago Visa ARS (+100k) = +40k
  // toAssign ARS = 300000 − 260000 − 40000 = 0
  const arsDespues = await readParaAsignar(page, "ARS");
  expect(arsDespues?.trim()).toBe("$ 0,00");

  // ─── Verificar Pago Visa ARS: firm = deuda = $100.000 ────────────────────
  await page.goto("/buckets");
  await page.getByText("Pago Visa ARS").click();
  await page.waitForURL(/\/buckets\/[0-9a-f-]+$/);
  // firm = 100000 (60k mi parte + 40k split diff), deuda = 100000 → equilibrio exacto.
  await expect(page.getByText(/Firme:.*100\.000,00.*Deuda:.*100\.000,00/)).toBeVisible();
  // No hay excedente ni faltante (firm == deuda).
  await expect(page.getByRole("button", { name: /Sacar excedente/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Cubrir faltante/ })).toHaveCount(0);
});
