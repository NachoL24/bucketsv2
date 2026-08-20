import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketAvailableFor } from "@/server/services/bucket-queries";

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

describe("bucket.fund", () => {
  it("fondear suma al allocated del mes y sube el disponible", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.bucket.fund({ bucketId: b.id, amount: "500" });
    expect((await bucketAvailableFor(db, b.id)).toString()).toBe("1500");
  });
});

describe("bucket.fund — cross-moneda", () => {
  it("fondear con moneda de origen distinta crea una fila de reserva", async () => {
    const api = await authedCaller(userId);
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });
    const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sourceCurrency).toBe("USD");
    expect(rows[0]!.allocated.toString()).toBe("415");
    expect(rows[0]!.indicativeRate!.toString()).toBe("1205");
  });

  it("fondear sin sourceCurrency usa la moneda del sobre (firme, sin rate)", async () => {
    const api = await authedCaller(userId);
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" });
    const rows = await db.bucketPeriod.findMany({ where: { bucketId: comida.id } });
    expect(rows[0]!.sourceCurrency).toBe("ARS");
    expect(rows[0]!.indicativeRate).toBeNull();
  });

  it("fondear con source ≠ moneda del sobre exige indicativeRate", async () => {
    const api = await authedCaller(userId);
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await expect(
      api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("bucket.fund — guard bucket de pago", () => {
  it("rechaza fund sobre el bucket de pago de una tarjeta", async () => {
    const api = await authedCaller(userId);
    const { paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    await expect(
      api.bucket.fund({ bucketId: paymentBucket.id, amount: "1000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("bucket.withdraw — guard bucket de pago", () => {
  it("rechaza withdraw sobre el bucket de pago de una tarjeta", async () => {
    const api = await authedCaller(userId);
    const { paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });
    // El guard del payment bucket corre ANTES del check de balance, así que rechaza
    // sin necesidad de fondear el bucket.
    await expect(
      api.bucket.withdraw({ bucketId: paymentBucket.id, sourceCurrency: "ARS", amount: "500" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("withdraw sobre un bucket normal sigue funcionando", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Ahorro", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "500" });
    await api.bucket.withdraw({ bucketId: b.id, sourceCurrency: "ARS", amount: "200" });
    expect((await bucketAvailableFor(db, b.id)).toString()).toBe("300");
  });

  it("permite retirar ahorros acumulados de meses anteriores aunque este mes no se haya fondeado", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Ahorro Acumulado", currency: "ARS" });
    // Fondeo en un período anterior (hace 2 meses)
    await db.bucketPeriod.create({
      data: {
        bucketId: b.id,
        periodStart: new Date("2026-01-01"),
        sourceCurrency: "ARS",
        allocated: "100000",
      },
    });
    expect((await bucketAvailableFor(db, b.id)).toString()).toBe("100000");

    // Retiramos 40000 en el mes corriente sin haber fondeado este mes
    await api.bucket.withdraw({ bucketId: b.id, sourceCurrency: "ARS", amount: "40000" });
    expect((await bucketAvailableFor(db, b.id)).toString()).toBe("60000");

    // Rechaza retirar más de lo que queda disponible (60000)
    await expect(
      api.bucket.withdraw({ bucketId: b.id, sourceCurrency: "ARS", amount: "70000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("permite retirar reserva en USD de un bucket en ARS", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Super Cross", currency: "ARS" });
    // Fondeo en USD
    await api.bucket.fund({ bucketId: b.id, sourceCurrency: "USD", amount: "100", indicativeRate: "1200" });
    
    // Retiramos 40 USD de la reserva
    await api.bucket.withdraw({ bucketId: b.id, sourceCurrency: "USD", amount: "40" });
    
    // Debería quedar 60 USD (equivalente a 72000 ARS a rate 1200)
    expect((await bucketAvailableFor(db, b.id, "1200")).toString()).toBe("72000");

    // Rechaza retirar más de 60 USD
    await expect(
      api.bucket.withdraw({ bucketId: b.id, sourceCurrency: "USD", amount: "70" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("bucket.reassign", () => {
  it("mueve plata de un bucket a otro sin cambiar el total asignado", async () => {
    const api = await authedCaller(userId);
    const a = await api.bucket.create({ name: "Super", currency: "ARS" });
    const c = await api.bucket.create({ name: "Salidas", currency: "ARS" });
    await api.bucket.fund({ bucketId: a.id, amount: "1000" });
    await api.bucket.reassign({ fromId: a.id, toId: c.id, amount: "300" });
    expect((await bucketAvailableFor(db, a.id)).toString()).toBe("700");
    expect((await bucketAvailableFor(db, c.id)).toString()).toBe("300");
  });

  it("rechaza monedas distintas", async () => {
    const api = await authedCaller(userId);
    const a = await api.bucket.create({ name: "Super", currency: "ARS" });
    const c = await api.bucket.create({ name: "USD", currency: "USD" });
    await expect(
      api.bucket.reassign({ fromId: a.id, toId: c.id, amount: "1" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
