import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketSlicesFor } from "@/server/services/bucket-queries";
import { money } from "@/lib/money";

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

describe("bucket.create", () => {
  it("crea un bucket simple (sin meta)", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Alquiler", currency: "ARS" });
    expect(b.name).toBe("Alquiler");
    expect(b.monthlyTarget).toBeNull();
    expect(b.goalTarget).toBeNull();
  });

  it("crea un bucket con meta mensual", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({
      name: "Super",
      currency: "ARS",
      monthlyTarget: "150000",
    });
    expect(b.monthlyTarget?.toString()).toBe("150000");
  });

  it("rechaza meta negativa", async () => {
    const api = await authedCaller(userId);
    await expect(
      api.bucket.create({ name: "x", currency: "ARS", monthlyTarget: "-1" }),
    ).rejects.toThrow();
  });
});

describe("bucket.update", () => {
  it("clears, preserves, and replaces a goal deadline with explicit patch semantics", async () => {
    const api = await authedCaller(userId);
    const bucket = await api.bucket.create({
      name: "Meta",
      currency: "ARS",
      goalTarget: "1000",
      goalDeadline: "2027-04-15",
    });

    const unchanged = await api.bucket.update({ id: bucket.id, name: "Meta edit" });
    expect(unchanged.goalDeadline?.toISOString().slice(0, 10)).toBe("2027-04-15");

    await expect(api.bucket.update({ id: bucket.id, goalDeadline: null })).resolves.toMatchObject({
      goalDeadline: null,
    });

    const replaced = await api.bucket.update({ id: bucket.id, goalDeadline: "2027-05-01" });
    expect(replaced.goalDeadline?.toISOString().slice(0, 10)).toBe("2027-05-01");
  });

  it("renombra y setea meta de un bucket propio", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    const updated = await api.bucket.update({
      id: b.id,
      name: "Supermercado",
      monthlyTarget: "100000",
    });
    expect(updated.name).toBe("Supermercado");
    expect(updated.monthlyTarget?.toString()).toBe("100000");
  });
});

describe("bucket.list / archive", () => {
  it("lista propios no archivados y archiva", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Alquiler", currency: "ARS" });
    expect(await api.bucket.list()).toHaveLength(1);
    await api.bucket.archive({ id: b.id });
    expect(await api.bucket.list()).toHaveLength(0);
  });
});

describe("bucket.paymentWithdrawExcess", () => {
  // Fixture: Pago Visa ARS con firme 205000 y deuda 200000 → excedente 5000.
  // Setup: credit_expense 200000 ARS (category firme) → firme = deuda = 200000.
  //        Luego bucket_transfer raw (+5000 firme) → firme = 205000, deuda = 200000.
  let paymentBucketId: string;

  beforeEach(async () => {
    const api = await authedCaller(userId);

    // Tarjeta ARS → crea automáticamente el bucket de pago.
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    paymentBucketId = paymentBucket.id;

    // Categoría ARS con fondeo firme.
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "200000" });

    // credit_expense 200000 ARS (same currency): firme = deuda = 200000.
    await db.movement.create({
      data: {
        userId,
        type: "credit_expense",
        occurredAt: new Date(),
        accountToId: visaArs.id,
        amountTo: "200000",
        currencyTo: "ARS",
        bucketId: cat.id,
        bucketToId: paymentBucket.id,
        bucketDelta: "-200000",
      },
    });

    // Añadir 5000 de firme extra: bucket_transfer hacia el payment bucket.
    await db.movement.create({
      data: {
        userId,
        type: "bucket_transfer",
        occurredAt: new Date(),
        bucketToId: paymentBucket.id,
        bucketDelta: "5000",
      },
    });
    // Result: firm = 205000, debt = 200000, excess = 5000.
  });

  it("saca a Para asignar solo si firme > deuda, hasta la diferencia", async () => {
    const api = await authedCaller(userId);
    await api.bucket.paymentWithdrawExcess({ bucketId: paymentBucketId, amount: "5000" });
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("200000");
    // Después del withdraw ya no hay excedente.
    await expect(api.bucket.paymentWithdrawExcess({ bucketId: paymentBucketId, amount: "1" }))
      .rejects.toThrow(/excedente/i);
  });
});

describe("bucket.paymentReleaseForeignSlice", () => {
  it("devuelve un slice extranjero excedente de una reserva de pago a Para asignar sin tocar la deuda", async () => {
    const api = await authedCaller(userId);
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    await api.account.create({ name: "Wallet USD", type: "wallet", currency: "USD", initialBalance: "25" });

    await db.movement.create({
      data: {
        userId,
        type: "credit_expense",
        occurredAt: new Date(),
        accountToId: visaArs.id,
        amountTo: "100",
        currencyTo: "ARS",
      },
    });
    await db.movement.create({
      data: {
        userId,
        type: "bucket_transfer",
        occurredAt: new Date(),
        bucketToId: paymentBucket.id,
        bucketDelta: "100",
      },
    });
    await db.movement.create({
      data: {
        userId,
        type: "bucket_transfer",
        occurredAt: new Date(),
        bucketId: paymentBucket.id,
        bucketDelta: "0",
        reserveDelta: "25",
        reserveCurrency: "USD",
      },
    });

    const before = await api.overview.get();
    const beforeUsd = before.toAssign.find((row) => row.currency === "USD")!.amount;

    await api.bucket.paymentReleaseForeignSlice({
      bucketId: paymentBucket.id,
      sourceCurrency: "USD",
      amount: "25",
    });

    const slices = await bucketSlicesFor(db, paymentBucket.id);
    expect(slices.firm.toString()).toBe("100");
    expect(slices.reserves.USD.toString()).toBe("0");
    const after = await api.overview.get();
    const afterUsd = after.toAssign.find((row) => row.currency === "USD")!.amount;
    expect(money(afterUsd).minus(money(beforeUsd)).toString()).toBe("25");
  });
});

describe("bucket.paymentCover", () => {
  // Fixture: Pago Visa ARS con firme 200000 y deuda 205000 → faltante 5000.
  // Pago Visa2 ARS sin firme y deuda 3000 → faltante 3000.
  let paymentBucketId: string;
  let paymentBucketId2: string;
  let ahorroId: string;

  beforeEach(async () => {
    const api = await authedCaller(userId);

    // Tarjeta 1: Visa ARS.
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    paymentBucketId = paymentBucket.id;

    // Categoría ARS con fondeo firme.
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "200000" });

    // credit_expense 200000 ARS (same currency): firme = deuda = 200000.
    await db.movement.create({
      data: {
        userId,
        type: "credit_expense",
        occurredAt: new Date(),
        accountToId: visaArs.id,
        amountTo: "200000",
        currencyTo: "ARS",
        bucketId: cat.id,
        bucketToId: paymentBucket.id,
        bucketDelta: "-200000",
      },
    });

    // Deuda extra de 5000 sin respaldo de firme: credit_expense sin categoría.
    await db.movement.create({
      data: {
        userId,
        type: "credit_expense",
        occurredAt: new Date(),
        accountToId: visaArs.id,
        amountTo: "5000",
        currencyTo: "ARS",
      },
    });
    // Result: firm = 200000, debt = 205000, shortfall = 5000.

    // Bucket de ahorro (para cubrir el faltante).
    const ahorro = await api.bucket.create({ name: "Ahorro ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: ahorro.id, amount: "50000" });
    ahorroId = ahorro.id;

    // Tarjeta 2: Visa2 ARS, sin firme, deuda 3000.
    const { account: visaArs2, paymentBucket: paymentBucket2 } = await api.account.createCreditCard({ name: "Visa2 ARS", currency: "ARS" });
    paymentBucketId2 = paymentBucket2.id;
    await db.movement.create({
      data: {
        userId,
        type: "credit_expense",
        occurredAt: new Date(),
        accountToId: visaArs2.id,
        amountTo: "3000",
        currencyTo: "ARS",
      },
    });
    // Result: firm = 0, debt = 3000, shortfall = 3000.
  });

  it("cubre faltante desde otro sobre, tope deuda − firme", async () => {
    const api = await authedCaller(userId);
    await api.bucket.paymentCover({ bucketId: paymentBucketId, amount: "5000", fromBucketId: ahorroId });
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("205000");
    // Después del cover ya no hay faltante.
    await expect(api.bucket.paymentCover({ bucketId: paymentBucketId, amount: "1", fromBucketId: ahorroId }))
      .rejects.toThrow(/faltante/i);
  });

  it("sin fromBucketId: sale de Para asignar (bucketToId seteado, bucketFromId null)", async () => {
    const api = await authedCaller(userId);
    await api.bucket.paymentCover({ bucketId: paymentBucketId2, amount: "3000" });
    const m = await db.movement.findFirst({ orderBy: { createdAt: "desc" } });
    expect(m!.bucketToId).toBe(paymentBucketId2);
    expect(m!.bucketFromId).toBeNull();
    expect((await bucketSlicesFor(db, paymentBucketId2)).firm.toString()).toBe("3000");
  });

  it("rechaza cubrir usando la reserva de pago de otra tarjeta como origen", async () => {
    const api = await authedCaller(userId);
    // paymentBucketId2 es el payment bucket de Visa2; usarlo como fromBucketId
    // drenaría la reserva de esa tarjeta, rompiendo su invariante.
    await expect(
      api.bucket.paymentCover({ bucketId: paymentBucketId, amount: "3000", fromBucketId: paymentBucketId2 }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
