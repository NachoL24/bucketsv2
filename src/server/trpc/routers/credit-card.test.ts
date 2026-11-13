import { describe, it, expect, beforeEach } from "vitest";
import Decimal from "decimal.js";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { resetDb } from "@/test/reset-db";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({
    session: { user: { id: userId }, expires: "2099-01-01" },
  });
  return appRouter.createCaller(ctx);
}

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

describe("createCreditCard", () => {
  it("crea la tarjeta y autovincula su bucket reserve de pago", async () => {
    const api = await authedCaller(userId);
    const { account, paymentBucket } = await api.account.createCreditCard({
      name: "Visa Galicia",
      currency: "ARS",
    });
    expect(account.type).toBe("credit_card");
    expect(account.paymentBucketId).toBe(paymentBucket.id);
    expect(paymentBucket.name).toBe("Pago Visa Galicia");
    expect(paymentBucket.currency).toBe("ARS");
  });
});

describe("credit_expense", () => {
  it("sin fondos previos en categoría: categoría en descubierto, cobertura de pago 0 y faltante igual al total", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    const cardDebt = await accountBalanceFor(db, card.id);
    const catSlices = await bucketSlicesFor(db, cat.id);
    const paymentSlices = await bucketSlicesFor(db, paymentBucket.id);
    const shortfall = cardDebt.minus(paymentSlices.firm);

    expect(cardDebt.toString()).toBe("5000"); // deuda
    expect(catSlices.firm.toString()).toBe("-5000"); // descubierto en categoría
    expect(paymentSlices.firm.toString()).toBe("0"); // reserva de pago NO recibe cobertura fantasma
    expect(shortfall.toString()).toBe("5000"); // faltante total
  });

  it("categoría parcialmente fondeada: categoría 20, gasto 30 => categoría -10, reserva pago 20, deuda 30, faltante 10", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "20" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "30",
    });

    const cardDebt = await accountBalanceFor(db, card.id);
    const catSlices = await bucketSlicesFor(db, cat.id);
    const paymentSlices = await bucketSlicesFor(db, paymentBucket.id);
    const shortfall = cardDebt.minus(paymentSlices.firm);

    expect(catSlices.firm.toString()).toBe("-10"); // categoría termina en -10
    expect(paymentSlices.firm.toString()).toBe("20"); // pago recibe SOLO los 20 reales pre-fondeados
    expect(cardDebt.toString()).toBe("30"); // deuda de la tarjeta es 30
    expect(shortfall.toString()).toBe("10"); // faltante (shortfall) es 10
  });

  it("categoría 100% fondeada: transfiere la totalidad al bucket de pago y no genera faltante", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "50" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "30",
    });

    const cardDebt = await accountBalanceFor(db, card.id);
    const catSlices = await bucketSlicesFor(db, cat.id);
    const paymentSlices = await bucketSlicesFor(db, paymentBucket.id);
    const shortfall = cardDebt.minus(paymentSlices.firm);

    expect(catSlices.firm.toString()).toBe("20");
    expect(paymentSlices.firm.toString()).toBe("30");
    expect(cardDebt.toString()).toBe("30");
    expect(shortfall.toString()).toBe("0");
  });

  it("cross-currency: categoría ARS con reserva USD transfiere solo el slice USD pre-fondeado y no el descubierto no fondeado", async () => {
    await db.user.update({
      where: { id: userId },
      data: { fxRateUsdArs: "1300" },
    });
    const api = await authedCaller(userId);
    const { account: cardUsd, paymentBucket } = await api.account.createCreditCard({
      name: "Visa USD",
      currency: "USD",
    });
    const cat = await api.bucket.create({ name: "Compras ARS", currency: "ARS" });
    // Pre-fondeo: únicamente USD 30 de reserva, 0 ARS firmes
    await api.bucket.fund({ bucketId: cat.id, amount: "30", sourceCurrency: "USD", indicativeRate: "1300" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: cardUsd.id,
      bucketId: cat.id,
      amountTo: "100",
      rate: "1300",
    });

    const cardDebt = await accountBalanceFor(db, cardUsd.id);
    const catSlices = await bucketSlicesFor(db, cat.id);
    const paymentSlices = await bucketSlicesFor(db, paymentBucket.id);

    // Categoría: agota sus USD 30 de reserva y el remanente (70 USD * 1300 = 91.000 ARS) queda en descubierto firme
    expect(catSlices.reserves["USD"]?.toString() ?? "0").toBe("0");
    expect(catSlices.firm.toString()).toBe("-91000");

    // El bucket de pago USD recibe solo los USD 30 reales pre-fondeados, NUNCA el descubierto en ARS no fondeado
    expect(paymentSlices.firm.toString()).toBe("30");
    expect(paymentSlices.reserves["ARS"]?.toString() ?? "0").toBe("0");
    expect(cardDebt.toString()).toBe("100");
    const shortfall = cardDebt.minus(paymentSlices.firm);
    expect(shortfall.toString()).toBe("70");
  });

  it("cross-currency preservando slices: categoría con reserva USD y firme ARS transfiere slices reales hasta su cobertura", async () => {
    await db.user.update({
      where: { id: userId },
      data: { fxRateUsdArs: "1000" },
    });
    const api = await authedCaller(userId);
    const { account: cardArs, paymentBucket } = await api.account.createCreditCard({
      name: "Visa ARS",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    // Pre-fondeo: 10.000 ARS firme + USD 10 de reserva (@1000 = 10.000 ARS) => Total disponible 20.000 ARS
    await api.bucket.fund({ bucketId: cat.id, amount: "10000" });
    await api.bucket.fund({ bucketId: cat.id, amount: "10", sourceCurrency: "USD", indicativeRate: "1000" });

    // Gasto de 30.000 ARS (supera los 20.000 pre-fondeados por 10.000)
    await api.movement.create({
      type: "credit_expense",
      accountToId: cardArs.id,
      bucketId: cat.id,
      amountTo: "30000",
    });

    const cardDebt = await accountBalanceFor(db, cardArs.id);
    const catSlices = await bucketSlicesFor(db, cat.id);
    const paymentSlices = await bucketSlicesFor(db, paymentBucket.id);

    // Categoría: agota los 10 USD de reserva y queda en -10.000 firme
    expect(catSlices.firm.toString()).toBe("-10000");
    expect(catSlices.reserves["USD"]?.toString() ?? "0").toBe("0");

    // Bucket de pago recibe exactamente los slices pre-fondeados: 10.000 firme + 10 USD de reserva
    expect(paymentSlices.firm.toString()).toBe("10000");
    expect(paymentSlices.reserves["USD"]?.toString()).toBe("10");

    expect(cardDebt.toString()).toBe("30000");
    // Cobertura total = 10.000 firme + 10 USD * 1000 = 20.000 ARS => Faltante = 10.000 ARS
    const coveredInArs = paymentSlices.firm.plus((paymentSlices.reserves["USD"] ?? new Decimal(0)).times("1000"));
    const shortfall = cardDebt.minus(coveredInArs);
    expect(shortfall.toString()).toBe("10000");
  });

  it("rechaza usar el bucket de pago como categoría", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    await expect(
      api.movement.create({
        type: "credit_expense",
        accountToId: card.id,
        bucketId: paymentBucket.id,
        amountTo: "100",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("credit_payment", () => {
  it("baja real, deuda y reserve; mantiene el invariante deuda == reserve cuando está fondeado", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "5000" });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });
    await api.movement.create({
      type: "credit_payment",
      accountFromId: bank.id,
      accountToId: card.id,
      amount: "2000",
    });

    expect((await accountBalanceFor(db, bank.id)).toString()).toBe("-2000");
    expect((await accountBalanceFor(db, card.id)).toString()).toBe("3000"); // deuda
    expect((await bucketSlicesFor(db, paymentBucket.id)).firm.toString()).toBe("3000");
  });

  it("registra sobrepago real con déficit y saldo a favor", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "5000" });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    await api.movement.create({ type: "credit_payment", accountFromId: bank.id, accountToId: card.id, amount: "6000" });
    expect((await accountBalanceFor(db, card.id)).toString()).toBe("-1000");
    expect((await bucketSlicesFor(db, card.paymentBucketId!)).firm.toString()).toBe("-1000");
  });
});

describe("guards de tarjeta", () => {
  it("no archiva una tarjeta con deuda; sí tras pagar el total", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "5000" });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    await expect(api.account.archive({ id: card.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    await api.movement.create({
      type: "credit_payment",
      accountFromId: bank.id,
      accountToId: card.id,
      amount: "5000",
    });
    await expect(api.account.archive({ id: card.id })).resolves.toMatchObject({
      id: card.id,
    });
  });

  it("no permite gastar manualmente contra el bucket reserve de pago", async () => {
    const api = await authedCaller(userId);
    const { paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });

    await expect(
      api.movement.create({
        type: "expense",
        accountFromId: bank.id,
        amountFrom: "100",
        bucketId: paymentBucket.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
