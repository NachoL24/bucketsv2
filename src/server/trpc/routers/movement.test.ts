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
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  const o = await db.user.create({
    data: { email: "otro@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
  otherUserId = o.id;
});

describe("movement: income / expense", () => {
  it("ajusta el balance de la cuenta y del bucket", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const bucket = await api.bucket.create({
      type: "monthly",
      name: "Super",
      currency: "ARS",
      monthlyBudget: "100000",
    });

    await api.movement.create({
      type: "income",
      accountToId: acc.id,
      amountTo: "1000",
      bucketId: bucket.id,
    });
    await api.movement.create({
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "300",
      bucketId: bucket.id,
    });

    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("700");
    expect((await bucketBalanceFor(db, bucket.id)).toString()).toBe("700");
  });

  it("rechaza asignar un bucket de otra moneda que la cuenta", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const usdBucket = await api.bucket.create({
      type: "goal",
      name: "Ahorro USD",
      currency: "USD",
    });

    await expect(
      api.movement.create({
        type: "income",
        accountToId: acc.id,
        amountTo: "1000",
        bucketId: usdBucket.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("movement: transfer", () => {
  it("misma moneda: resta del origen y suma al destino", async () => {
    const api = await authedCaller(userId);
    const a = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const b = await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });

    await api.movement.create({ type: "income", accountToId: a.id, amountTo: "1000" });
    await api.movement.create({
      type: "transfer",
      accountFromId: a.id,
      accountToId: b.id,
      amount: "400",
    });

    expect((await accountBalanceFor(db, a.id)).toString()).toBe("600");
    expect((await accountBalanceFor(db, b.id)).toString()).toBe("400");
  });

  it("rechaza transferencia entre monedas distintas", async () => {
    const api = await authedCaller(userId);
    const ars = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const usd = await api.account.create({ name: "Galicia USD", type: "bank", currency: "USD" });

    await expect(
      api.movement.create({
        type: "transfer",
        accountFromId: ars.id,
        accountToId: usd.id,
        amount: "100",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("movement: exchange", () => {
  it("monedas distintas: aplica cada pata y calcula la cotización", async () => {
    const api = await authedCaller(userId);
    const usd = await api.account.create({ name: "Galicia USD", type: "bank", currency: "USD" });
    const ars = await api.account.create({ name: "Galicia ARS", type: "bank", currency: "ARS" });

    await api.movement.create({ type: "income", accountToId: usd.id, amountTo: "100" });
    const ex = await api.movement.create({
      type: "exchange",
      accountFromId: usd.id,
      accountToId: ars.id,
      amountFrom: "100",
      amountTo: "118750",
    });

    expect(ex.fxRate?.toString()).toBe("1187.5");
    expect((await accountBalanceFor(db, usd.id)).toString()).toBe("0"); // 100 - 100
    expect((await accountBalanceFor(db, ars.id)).toString()).toBe("118750");
  });

  it("rechaza exchange entre misma moneda", async () => {
    const api = await authedCaller(userId);
    const a = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const b = await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });

    await expect(
      api.movement.create({
        type: "exchange",
        accountFromId: a.id,
        accountToId: b.id,
        amountFrom: "100",
        amountTo: "100",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("movement: bucket_transfer", () => {
  it("mueve presupuesto entre buckets de la misma moneda", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const from = await api.bucket.create({
      type: "monthly",
      name: "Super",
      currency: "ARS",
      monthlyBudget: "100000",
    });
    const to = await api.bucket.create({
      type: "reserve",
      name: "Alquiler",
      currency: "ARS",
    });

    // Cargo el bucket origen con un income asignado.
    await api.movement.create({
      type: "income",
      accountToId: acc.id,
      amountTo: "1000",
      bucketId: from.id,
    });
    await api.movement.create({
      type: "bucket_transfer",
      bucketFromId: from.id,
      bucketToId: to.id,
      amount: "250",
    });

    expect((await bucketBalanceFor(db, from.id)).toString()).toBe("750");
    expect((await bucketBalanceFor(db, to.id)).toString()).toBe("250");
  });
});

describe("movement: aislamiento por usuario", () => {
  it("no permite operar con la cuenta de otro usuario", async () => {
    const api = await authedCaller(userId);
    const otherApi = await authedCaller(otherUserId);
    const ajena = await otherApi.account.create({ name: "Ajena", type: "bank", currency: "ARS" });

    await expect(
      api.movement.create({ type: "income", accountToId: ajena.id, amountTo: "1000" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("list devuelve solo los movimientos del usuario, más nuevos primero", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({
      type: "income",
      accountToId: acc.id,
      amountTo: "100",
      occurredAt: "2026-01-01T10:00:00.000Z",
    });
    await api.movement.create({
      type: "income",
      accountToId: acc.id,
      amountTo: "200",
      occurredAt: "2026-02-01T10:00:00.000Z",
    });

    const list = await api.movement.list();
    expect(list).toHaveLength(2);
    expect(list[0].amountTo?.toString()).toBe("200"); // más nuevo primero
  });
});
