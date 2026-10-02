import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { accountBalanceFor, bucketAvailableFor } from "@/server/services/bucket-queries";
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
  it("income ajusta solo la cuenta; expense ajusta cuenta y disponible del bucket", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const bucket = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: bucket.id, amount: "1000" });

    await api.movement.create({ type: "income", accountToId: acc.id, amountTo: "1000" });
    await api.movement.create({
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "300",
      bucketId: bucket.id,
    });

    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("700");
    expect((await bucketAvailableFor(db, bucket.id)).toString()).toBe("700");
  });

  it("rechaza un expense con bucket de otra moneda que la cuenta", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const usdBucket = await api.bucket.create({ name: "Ahorro USD", currency: "USD" });
    await expect(
      api.movement.create({
        type: "expense",
        accountFromId: acc.id,
        amountFrom: "100",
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
      api.movement.create({ type: "transfer", accountFromId: ars.id, accountToId: usd.id, amount: "100" }),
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
    expect((await accountBalanceFor(db, usd.id)).toString()).toBe("0");
    expect((await accountBalanceFor(db, ars.id)).toString()).toBe("118750");
  });

  it("convierte las asignaciones de sobres emparejados junto con las cuentas", async () => {
    const api = await authedCaller(userId);
    const usd = await api.account.create({ name: "ARQ", type: "wallet", currency: "USD" });
    const ars = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const usdBucket = await api.bucket.create({ name: "Ahorro", currency: "USD" });
    const arsBucket = await api.bucket.create({ name: " ahorro ", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: usd.id, amountTo: "100" });
    await api.bucket.fund({ bucketId: usdBucket.id, amount: "100" });

    const exchange = await api.movement.create({
      type: "exchange",
      accountFromId: usd.id,
      accountToId: ars.id,
      amountFrom: "100",
      amountTo: "118750",
      bucketConversions: [{
        bucketFromId: usdBucket.id,
        bucketToId: arsBucket.id,
        amountFrom: "100",
        amountTo: "118750",
      }],
    });

    expect((await bucketAvailableFor(db, usdBucket.id)).toString()).toBe("0");
    expect((await bucketAvailableFor(db, arsBucket.id)).toString()).toBe("118750");
    expect(await db.movement.count({ where: { userId, type: "bucket_exchange" } })).toBe(1);
    const overview = await api.overview.get();
    expect(overview.toAssign.find((item) => item.currency === "USD")?.amount).toBe("0");
    expect(overview.toAssign.find((item) => item.currency === "ARS")?.amount).toBe("0");
    const usdDetail = await api.bucket.detail({ id: usdBucket.id });
    const arsDetail = await api.bucket.detail({ id: arsBucket.id });
    expect(usdDetail.history[0]?.available).toBe("0");
    expect(usdDetail.history[0]?.transferred).toBe("-100");
    expect(arsDetail.history[0]?.available).toBe("118750");
    expect(arsDetail.history[0]?.transferred).toBe("118750");

    await api.movement.delete({ id: exchange.id });
    expect(await db.movement.count({ where: { parentMovementId: exchange.id } })).toBe(0);
    expect((await bucketAvailableFor(db, usdBucket.id)).toString()).toBe("100");
    expect((await bucketAvailableFor(db, arsBucket.id)).toString()).toBe("0");
  });

  it("rechaza convertir más saldo del que tiene el sobre de origen", async () => {
    const api = await authedCaller(userId);
    const usd = await api.account.create({ name: "ARQ", type: "wallet", currency: "USD" });
    const ars = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const usdBucket = await api.bucket.create({ name: "Ahorro", currency: "USD" });
    const arsBucket = await api.bucket.create({ name: "Ahorro", currency: "ARS" });
    await api.bucket.fund({ bucketId: usdBucket.id, amount: "10" });
    await expect(api.movement.create({
      type: "exchange",
      accountFromId: usd.id,
      accountToId: ars.id,
      amountFrom: "100",
      amountTo: "118750",
      bucketConversions: [{
        bucketFromId: usdBucket.id,
        bucketToId: arsBucket.id,
        amountFrom: "11",
        amountTo: "13062.5",
      }],
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.movement.count({ where: { userId, type: "exchange" } })).toBe(0);
  });

  it("rechaza exchange entre misma moneda", async () => {
    const api = await authedCaller(userId);
    const a = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const b = await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });
    await expect(
      api.movement.create({ type: "exchange", accountFromId: a.id, accountToId: b.id, amountFrom: "100", amountTo: "100" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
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
    expect(list[0].amountTo?.toString()).toBe("200");
  });
});
