import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";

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

describe("bucket.detail", () => {
  it("devuelve disponible (string) y la grilla histórica del mes", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });
    const b = await api.bucket.create({
      name: "Super",
      currency: "ARS",
      monthlyTarget: "100000",
    });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.movement.create({
      type: "expense",
      accountFromId: acc.id,
      amountFrom: "300",
      bucketId: b.id,
    });

    const d = await api.bucket.detail({ id: b.id });
    expect(d.name).toBe("Super");
    expect(d.available).toBe("700");
    expect(d.monthlyTarget).toBe("100000");
    expect(d.history[0].allocated).toBe("1000");
    expect(d.history[0].spent).toBe("300");
    expect(d.history[0].available).toBe("700");
  });

  it("la grilla acumula firme + reserva del mismo mes (no la pisa) y coincide con el disponible", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Walbit", type: "wallet", currency: "USD", initialBalance: "2000" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    // Dos filas en el mismo período: firme ARS 1000 + reserva USD 415 @ 1205.
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" });
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    const d = await api.bucket.detail({ id: comida.id });
    // 1000 firme + 415 × 1205 (500075) estimado = 501075.
    expect(d.available).toBe("501075");
    expect(d.history).toHaveLength(1); // un solo mes, acumulado (no pisado)
    expect(d.history[0].allocated).toBe("501075");
    expect(d.history[0].available).toBe(d.available);
  });

  it("expone el desglose de fondeo del mes por moneda (firme + reservas) = tope para sacar", async () => {
    const api = await authedCaller(userId);
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: comida.id, amount: "1000" }); // firme ARS
    await api.bucket.fund({ bucketId: comida.id, amount: "415", sourceCurrency: "USD", indicativeRate: "1205" });

    const d = await api.bucket.detail({ id: comida.id });
    expect(d.funding.find((f) => f.sourceCurrency === "ARS")!.amount).toBe("1000");
    expect(d.funding.find((f) => f.sourceCurrency === "USD")!.amount).toBe("415");
  });

  it("detail de bucket de pago incluye slices pendientes, firme y deuda", async () => {
    const api = await authedCaller(userId);

    // Cotización de referencia para flujo 2 (credit_expense sin rate explícito).
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1300" } });

    // Tarjeta ARS → crea automáticamente el bucket de pago.
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({ name: "Visa ARS", currency: "ARS" });

    // Categoría ARS fondeada con US$200 de reserva.
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "200", sourceCurrency: "USD", indicativeRate: "1300" });

    // credit_expense flujo 2: amountTo=200000 → reserveDelta=-153.8462 USD (200000/1300 redondeado a 4 dec).
    // El bucket de pago recibe el slice USD por la regla de oro.
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: cat.id,
      amountTo: "200000",
    });

    const d = await api.bucket.detail({ id: paymentBucket.id });
    expect(d.isPaymentBucket).toBe(true);
    expect(d.slices).toEqual([{ currency: "USD", amount: "153.8462" }]);
    expect(d.firm).toBe("0");
    expect(d.debt).toBe("200000");
  });
});

describe("bucket.detail — campo movements", () => {
  it("retorna lista de movimientos vacía si no hay ninguno", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({ name: "Vacaciones", currency: "ARS" });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements).toEqual([]);
  });

  it("expense: firmDelta negativo e incluye nombre de cuenta", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "1000" });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: b.id });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements).toHaveLength(1);
    const m = d.movements[0]!;
    expect(m.type).toBe("expense");
    expect(m.firmDelta).toBe("-300");
    expect(m.reserveDelta).toBeNull();
    expect(m.counterpartAccountName).toBe("Galicia");
    expect(m.counterpartBucketName).toBeNull();
  });

  it("bucket_transfer: firmDelta con signo correcto para origen y destino", async () => {
    const api = await authedCaller(userId);
    const vac = await api.bucket.create({ name: "Vacaciones", currency: "ARS" });
    const comida = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.bucket.fund({ bucketId: vac.id, amount: "5000" });
    await api.movement.create({ type: "bucket_transfer", bucketFromId: vac.id, bucketToId: comida.id, amount: "1000" });

    const dVac = await api.bucket.detail({ id: vac.id });
    const outbound = dVac.movements.find((m) => m.type === "bucket_transfer")!;
    expect(outbound.firmDelta).toBe("-1000");
    expect(outbound.counterpartBucketName).toBe("Comida");
    expect(outbound.counterpartAccountName).toBeNull();

    const dComida = await api.bucket.detail({ id: comida.id });
    const inbound = dComida.movements.find((m) => m.type === "bucket_transfer")!;
    expect(inbound.firmDelta).toBe("1000");
    expect(inbound.counterpartBucketName).toBe("Vacaciones");
  });

  it("movimientos ordenados más reciente primero", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const b = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: b.id, amount: "2000" });
    const past = new Date("2026-01-01T10:00:00Z").toISOString();
    const recent = new Date("2026-06-01T10:00:00Z").toISOString();
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "100", bucketId: b.id, occurredAt: past });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "200", bucketId: b.id, occurredAt: recent });

    const d = await api.bucket.detail({ id: b.id });

    expect(d.movements[0]!.occurredAt).toBe(recent);
    expect(d.movements[1]!.occurredAt).toBe(past);
  });
});
