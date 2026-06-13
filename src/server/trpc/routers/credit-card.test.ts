import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { accountBalanceFor, bucketBalanceFor } from "@/server/services/balances";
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
    expect(paymentBucket.type).toBe("reserve");
    expect(paymentBucket.name).toBe("Pago Visa Galicia");
    expect(paymentBucket.currency).toBe("ARS");
  });
});

describe("credit_expense", () => {
  it("baja la categoría, sube la deuda y el reserve (deuda == reserve)", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({
      type: "monthly",
      name: "Salidas",
      currency: "ARS",
      monthlyBudget: "100000",
    });

    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    expect((await accountBalanceFor(db, card.id)).toString()).toBe("5000"); // deuda
    expect((await bucketBalanceFor(db, cat.id)).toString()).toBe("-5000"); // categoría
    expect((await bucketBalanceFor(db, paymentBucket.id)).toString()).toBe("5000"); // reserve
  });

  it("rechaza una categoría de tipo reserve", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const reserve = await api.bucket.create({
      type: "reserve",
      name: "Alquiler",
      currency: "ARS",
    });

    await expect(
      api.movement.create({
        type: "credit_expense",
        accountToId: card.id,
        bucketId: reserve.id,
        amountTo: "100",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("credit_payment", () => {
  it("baja real, deuda y reserve; mantiene el invariante deuda == reserve", async () => {
    const api = await authedCaller(userId);
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({
      type: "monthly",
      name: "Salidas",
      currency: "ARS",
      monthlyBudget: "100000",
    });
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
    expect((await bucketBalanceFor(db, paymentBucket.id)).toString()).toBe("3000"); // reserve == deuda
  });

  it("rechaza pagar más de lo reservado", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({
      type: "monthly",
      name: "Salidas",
      currency: "ARS",
      monthlyBudget: "100000",
    });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "5000",
    });

    await expect(
      api.movement.create({
        type: "credit_payment",
        accountFromId: bank.id,
        accountToId: card.id,
        amount: "6000",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("guards de tarjeta", () => {
  it("no archiva una tarjeta con deuda; sí tras pagar el total", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({
      type: "monthly",
      name: "Salidas",
      currency: "ARS",
      monthlyBudget: "100000",
    });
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

  it("no permite mover plata manualmente al bucket reserve de pago", async () => {
    const api = await authedCaller(userId);
    const { paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });

    await expect(
      api.movement.create({
        type: "income",
        accountToId: bank.id,
        amountTo: "100",
        bucketId: paymentBucket.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
