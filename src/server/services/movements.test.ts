import { describe, it, expect, beforeEach } from "vitest";
import Decimal from "decimal.js";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { getOverview } from "@/server/services/overview";
import { createCreditCard } from "@/server/services/credit-cards";
import { bucketDetailForUser } from "@/server/services/details";
import { createInput } from "@/server/trpc/routers/movement";
import type { Account, Bucket } from "@prisma/client";

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

async function realAccount(currency: "ARS" | "USD" = "ARS") {
  return db.account.create({
    data: { userId, name: "Galicia", type: "bank", currency },
  });
}

describe("createMovement: adjustment", () => {
  it("delta positivo entra por accountTo y sube el balance", async () => {
    const acc = await realAccount();
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "10000",
    });

    expect(mov.type).toBe("adjustment");
    expect(mov.accountToId).toBe(acc.id);
    expect(mov.amountTo?.toString()).toBe("10000");
    expect(mov.currencyTo).toBe("ARS");
    expect(mov.accountFromId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("10000");
  });

  it("delta negativo sale por accountFrom y baja el balance", async () => {
    const acc = await realAccount();
    await createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "10000" });
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "-3000",
    });

    expect(mov.accountFromId).toBe(acc.id);
    expect(mov.amountFrom?.toString()).toBe("3000");
    expect(mov.currencyFrom).toBe("ARS");
    expect(mov.accountToId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("7000");
  });

  it("rechaza delta cero", async () => {
    const acc = await realAccount();
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "0" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rechaza ajustar una tarjeta de crédito", async () => {
    const { account: card } = await createCreditCard(db, userId, { name: "Visa", currency: "ARS" });
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: card.id, delta: "5000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("propaga la moneda de la cuenta (USD)", async () => {
    const acc = await realAccount("USD");
    const pos = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "200",
    });
    expect(pos.currencyTo).toBe("USD");

    const neg = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "-50",
    });
    expect(neg.currencyFrom).toBe("USD");
  });
});

describe("createMovement: expense (cross-moneda + split)", () => {
  let arsAccount: Account;
  let usdAccount: Account;
  let arsBucket: Bucket;
  let arsBucketSinReserva: Bucket;

  beforeEach(async () => {
    arsAccount = await db.account.create({
      data: { userId, name: "Galicia ARS", type: "bank", currency: "ARS" },
    });
    usdAccount = await db.account.create({
      data: { userId, name: "Galicia USD", type: "bank", currency: "USD" },
    });
    arsBucket = await db.bucket.create({
      data: { userId, name: "Comida ARS", currency: "ARS" },
    });
    // Fondear arsBucket con US$30 de reserva
    await db.bucketPeriod.create({
      data: {
        bucketId: arsBucket.id,
        periodStart: new Date("2026-07-01"),
        allocated: "30",
        sourceCurrency: "USD",
        indicativeRate: "1300",
      },
    });
    arsBucketSinReserva = await db.bucket.create({
      data: { userId, name: "Sin Reserva ARS", currency: "ARS" },
    });
  });

  it("expense cross-moneda: consume reserva 1:1 y el resto firme con cotización", async () => {
    // Sobre ARS con reserva de US$30 fondeada; gasto de US$100 desde cuenta USD.
    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: usdAccount.id,
      amountFrom: "100",
      bucketId: arsBucket.id,
      rate: "1300",
    });
    expect(m.reserveDelta?.toString()).toBe("-30");
    expect(m.reserveCurrency).toBe("USD");
    expect(m.bucketDelta?.toString()).toBe("-91000");
    expect(m.fxRate?.toString()).toBe("1300");
  });

  it("expense con split: el sobre solo descuenta mi parte", async () => {
    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: arsAccount.id,
      amountFrom: "100000",
      bucketId: arsBucket.id,
      bucketAmount: "60000",
    });
    expect(m.amountFrom?.toString()).toBe("100000");
    expect(m.bucketDelta?.toString()).toBe("-60000");
    expect(m.reserveDelta).toBeNull();
    expect(m.reserveCurrency).toBeNull();
    expect(m.fxRate).toBeNull();
  });

  it("expense cross-moneda + split: solo mi parte se convierte vía slices", async () => {
    // arsBucket tiene US$30 de reserva; mi parte es US$50 del total de US$100.
    // Consume: 30 reserva 1:1 + (50-30=20) × 1300 = 26000 firme.
    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: usdAccount.id,
      amountFrom: "100",
      bucketId: arsBucket.id,
      bucketAmount: "50",
      rate: "1300",
    });
    expect(m.amountFrom?.toString()).toBe("100");
    expect(m.reserveDelta?.toString()).toBe("-30");
    expect(m.bucketDelta?.toString()).toBe("-26000");
    expect(m.fxRate?.toString()).toBe("1300");
  });

  it("expense rechaza bucketAmount mayor al total", async () => {
    await expect(
      createMovement(db, userId, {
        type: "expense",
        accountFromId: arsAccount.id,
        amountFrom: "100",
        bucketId: arsBucket.id,
        bucketAmount: "200",
      }),
    ).rejects.toThrow(/mi parte/i);
  });

  it("expense cross-moneda sin cotización ni reserva suficiente: pide cotización", async () => {
    await expect(
      createMovement(db, userId, {
        type: "expense",
        accountFromId: usdAccount.id,
        amountFrom: "100",
        bucketId: arsBucketSinReserva.id,
      }),
    ).rejects.toThrow(/cotización/i);
  });

  it("expense same-currency puramente firme: fxRate queda null aunque user tenga cotización", async () => {
    // Regresión: antes del fix, planToSliceFields recibía arsPerUsd del user como
    // fxFallback y lo estampaba en fxRate aunque no hubiera conversión alguna.
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1300" } });

    // Sobre ARS fondeado con firme ARS (sourceCurrency === bucket.currency).
    const bucketFirme = await db.bucket.create({
      data: { userId, name: "Comida ARS firme", currency: "ARS" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: bucketFirme.id,
        periodStart: new Date("2026-07-01"),
        allocated: "300000",
        sourceCurrency: "ARS",
        indicativeRate: null,
      },
    });

    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: arsAccount.id,
      amountFrom: "5000",
      bucketId: bucketFirme.id,
    });

    expect(m.fxRate).toBeNull();
    expect(m.bucketDelta?.toString()).toBe("-5000");
    expect(m.reserveDelta).toBeNull();
    expect(m.reserveCurrency).toBeNull();
  });

  it("expense directo ARS no consume la reserva USD del sobre", async () => {
    // Usuario con cotización de referencia 1300 ARS/USD.
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1300" } });

    // Sobre ARS fondeado SOLO con reserva USD: US$200, sin firme.
    const bucket = await db.bucket.create({ data: { userId, name: "Vacaciones ARS", currency: "ARS" } });
    await db.bucketPeriod.create({
      data: {
        bucketId: bucket.id,
        periodStart: new Date("2026-07-01"),
        allocated: "200",
        sourceCurrency: "USD",
        indicativeRate: "1300",
      },
    });

    // El débito ARS deja el gasto como déficit firme; la reserva USD queda intacta.
    const m = await createMovement(db, userId, {
      type: "expense",
      accountFromId: arsAccount.id,
      amountFrom: "200000",
      bucketId: bucket.id,
    });

    expect(m.reserveCurrency).toBeNull();
    expect(m.reserveDelta).toBeNull();
    expect(m.bucketDelta?.toString()).toBe("-200000");
  });
});

describe("createMovement: credit_expense (cross-moneda + split)", () => {
  let visaArs: Account;
  let visaUsd: Account;
  let superBucket: Bucket;
  let comprasArs: Bucket;
  let usdToAssignBefore: string;
  let arsToAssignBefore: string;

  beforeEach(async () => {
    // El flujo 2 necesita cotización de referencia para consumir reservas.
    await db.user.update({
      where: { id: userId },
      data: { fxRateUsdArs: "1300" },
    });

    const visaArsResult = await createCreditCard(db, userId, { name: "Visa ARS", currency: "ARS" });
    visaArs = visaArsResult.account;
    const visaUsdResult = await createCreditCard(db, userId, { name: "Visa USD", currency: "USD" });
    visaUsd = visaUsdResult.account;

    // Sobre ARS fondeado con US$200 de reserva (flujo 2 y split).
    superBucket = await db.bucket.create({
      data: { userId, name: "Super ARS", currency: "ARS" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: superBucket.id,
        periodStart: new Date("2026-07-01"),
        allocated: "200",
        sourceCurrency: "USD",
        indicativeRate: "1300",
      },
    });

    // Sobre ARS fondeado con US$30 de reserva (flujo Uruguay cross-moneda).
    comprasArs = await db.bucket.create({
      data: { userId, name: "Compras ARS", currency: "ARS" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: comprasArs.id,
        periodStart: new Date("2026-07-01"),
        allocated: "30",
        sourceCurrency: "USD",
        indicativeRate: "1300",
      },
    });

    // Capturar "Para asignar" antes de cualquier gasto para verificar que no se mueve.
    const overviewBefore = await getOverview(db, userId);
    usdToAssignBefore = overviewBefore.toAssign.find((t) => t.currency === "USD")?.amount ?? "0";
    arsToAssignBefore = overviewBefore.toAssign.find((t) => t.currency === "ARS")?.amount ?? "0";
  });

  it("credit_expense flujo 2: marca el consumo de reserva y Para asignar no se mueve", async () => {
    // Sobre ARS con US$200 de reserva; tarjeta ARS; sin cotización en el input
    // → usa fxRateUsdArs del usuario (1300). Gasto $200.000 consume 200000/1300 ≈ 153.8462 USD.
    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: superBucket.id,
      amountTo: "200000",
    });
    expect(m.reserveCurrency).toBe("USD");
    expect(m.reserveDelta?.toString()).toBe("-153.8462");
    expect(m.bucketDelta).toBeNull();

    const overviewAfter = await getOverview(db, userId);
    const usd = overviewAfter.toAssign.find((t) => t.currency === "USD")!;
    const ars = overviewAfter.toAssign.find((t) => t.currency === "ARS")!;
    expect(usd.amount).toBe(usdToAssignBefore);
    expect(ars.amount).toBe(arsToAssignBefore);

    // Regla de oro: el bucket de pago recibe los mismos slices que entregó la categoría.
    // US$153.8462 de reserva viajan al pago; el diff (200000 - 153.8462×1300 = -0.06) se clampa a 0.
    const pago = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect((pago.reserves["USD"] ?? new Decimal(0)).toString()).toBe("153.8462");
    expect(pago.firm.toString()).toBe("0");
  });

  it("credit_expense cross-moneda (Uruguay): tarjeta USD contra sobre ARS", async () => {
    // comprasArs tiene US$30 de reserva; tarjeta USD; gasto US$100.
    // Algoritmo: 30 a reserva 1:1, resto 70 × 1300 = $91.000 al firme.
    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaUsd.id,
      bucketId: comprasArs.id,
      amountTo: "100",
      rate: "1300",
    });
    expect(m.amountTo?.toString()).toBe("100");
    expect(m.currencyTo).toBe("USD");
    expect(m.reserveDelta?.toString()).toBe("-30");
    expect(m.bucketDelta?.toString()).toBe("-91000");

    // Regla de cobertura explícita: el bucket de pago (USD) recibe solo los slices efectivamente pre-fondeados.
    // Firm: los US$30 de reserva pre-fondeados viajan 1:1. El remanente en descubierto no genera reserva en el pago.
    const pago = await bucketSlicesFor(db, visaUsd.paymentBucketId!);
    expect(pago.firm.toString()).toBe("30");
    expect(pago.reserves["ARS"]?.toString() ?? "0").toBe("0");
  });

  it("credit_expense con split: deuda completa en tarjeta, sobre solo mi parte, pago recibe solo cobertura pre-fondeada", async () => {
    // Total $100.000; mi parte $60.000. La deuda de la tarjeta sube 100.000.
    // superBucket tiene US$200 reserve; 60000 ARS consume roundMoney(60000/1300)=46.1538 USD de reserva.
    // El bucket de pago recibe únicamente la reserva efectivamente pre-fondeada (46.1538 USD), sin cobertura fantasma por el split.
    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: superBucket.id,
      amountTo: "100000",
      bucketAmount: "60000",
    });
    expect(m.amountTo?.toString()).toBe("100000");
    expect((await accountBalanceFor(db, visaArs.id)).toString()).toBe("100000");

    const pago = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect(pago.firm.toString()).toBe("0");
    expect((pago.reserves["USD"] ?? new Decimal(0)).toString()).toBe("46.1538");
  });

  it("conserva deuda y recupero sin consumir la categoría ni crear cobertura para una compra 100% a recuperar", async () => {
    const input = createInput.parse({
      type: "credit_expense", accountToId: visaArs.id, bucketId: superBucket.id,
      amountTo: "250000", bucketAmount: "0", sharedWith: "Contacto de prueba",
      occurredAt: "2026-07-10T15:00:00.000Z",
    });
    const movement = await createMovement(db, userId, input);
    expect(movement.bucketCoveredDelta?.toString()).toBe("0");
    expect((await accountBalanceFor(db, visaArs.id)).toString()).toBe("250000");
    expect((await db.recovery.findFirstOrThrow({ where: { movementId: movement.id } })).amount.toString()).toBe("250000");
    const category = await bucketSlicesFor(db, superBucket.id);
    expect(category.firm.toString()).toBe("0");
    expect(category.reserves.USD?.toString()).toBe("200");
    const payment = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect(payment.firm.toString()).toBe("0");
    expect(Object.keys(payment.reserves)).toHaveLength(0);
    const detail = await bucketDetailForUser(db, userId, superBucket.id);
    expect(detail.history).toMatchObject([{ month: "2026-07-01", spent: "0", available: "260000" }]);
  });

  it("credit_expense rechaza mi parte mayor al total (split inválido)", async () => {
    await expect(
      createMovement(db, userId, {
        type: "credit_expense",
        accountToId: visaArs.id,
        bucketId: superBucket.id,
        amountTo: "1000",
        bucketAmount: "2000",
      }),
    ).rejects.toThrow(/mi parte/i);
  });

  it("credit_expense same-currency sin fondos previos: categoría en descubierto y pago no recibe cobertura fantasma", async () => {
    // Sobre ARS sin reservas ni fondeo previo; tarjeta ARS; sin rate → categoría en descubierto (-5000).
    // El bucket de pago no recibe cobertura firme ficticia (pago.firm = 0).
    const pureArs = await db.bucket.create({ data: { userId, name: "Puro ARS", currency: "ARS" } });
    const m = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: pureArs.id,
      amountTo: "5000",
    });
    expect(m.bucketDelta?.toString()).toBe("-5000");
    expect(m.reserveDelta).toBeNull();
    expect(m.reserveCurrency).toBeNull();

    const pago = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect(pago.firm.toString()).toBe("0");
    expect(Object.keys(pago.reserves)).toHaveLength(0);
  });
});

describe("createMovement: credit_payment (déficit explícito)", () => {
  it("credit_payment: registra el pago real sin convertir reservas extranjeras", async () => {
    // Setup: tarjeta ARS, banco ARS, sobre ARS con reserva USD.
    const bancoArs = await db.account.create({
      data: { userId, name: "Banco ARS", type: "bank", currency: "ARS" },
    });
    const { account: visaArs } = await createCreditCard(db, userId, {
      name: "Visa ARS",
      currency: "ARS",
    });
    const bucket = await db.bucket.create({
      data: { userId, name: "Super ARS", currency: "ARS" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: bucket.id,
        periodStart: new Date("2026-07-01"),
        allocated: "200",
        sourceCurrency: "USD",
        indicativeRate: "1300",
      },
    });
    // Usuario con cotización de referencia (necesaria para flujo 2).
    await db.user.update({
      where: { id: userId },
      data: { fxRateUsdArs: "1300" },
    });

    // Gasto flujo 2: $200.000 contra tarjeta ARS; la categoría ARS entrega
    // US$153.8462 de su reserva al bucket de pago → firme del pago = 0.
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: bucket.id,
      amountTo: "200000",
    });

    // Verificar setup: el bucket de pago tiene slice USD pero firme 0.
    const pago = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect(pago.firm.toString()).toBe("0");
    expect((pago.reserves["USD"] ?? new Decimal(0)).gt(0)).toBe(true);

    await createMovement(db, userId, {
        type: "credit_payment",
        accountFromId: bancoArs.id,
        accountToId: visaArs.id,
        amount: "200000",
      });
    const after = await bucketSlicesFor(db, visaArs.paymentBucketId!);
    expect(after.firm.toString()).toBe("-200000");
    expect(after.reserves.USD.toString()).toBe(pago.reserves.USD.toString());
  });
});
