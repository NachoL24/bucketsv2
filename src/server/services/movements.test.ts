import { describe, it, expect, beforeEach } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor } from "@/server/services/balances";
import { createCreditCard } from "@/server/services/credit-cards";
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
});
