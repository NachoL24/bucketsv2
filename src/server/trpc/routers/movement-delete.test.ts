import { describe, it, expect, beforeEach } from "vitest";
import Decimal from "decimal.js";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { createMovement } from "@/server/services/movements";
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

describe("movement.delete", () => {
  it("borra el movimiento y revierte el balance", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const m = await api.movement.create({
      type: "income",
      accountToId: acc.id,
      amountTo: "1000",
    });
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("1000");

    await api.movement.delete({ id: m.id });

    expect(await api.movement.list()).toHaveLength(0);
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("0");
  });

  it("no permite borrar el movimiento de otro usuario", async () => {
    const otherApi = await authedCaller(otherUserId);
    const ajena = await otherApi.account.create({ name: "Ajena", type: "bank", currency: "ARS" });
    const m = await otherApi.movement.create({
      type: "income",
      accountToId: ajena.id,
      amountTo: "1000",
    });

    const api = await authedCaller(userId);
    await expect(api.movement.delete({ id: m.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("movement.delete — invariante de borrado: credit_expense marcado restaura todo", () => {
  it("borrar credit_expense flujo 2 restaura slices del bucket de pago y de la categoría", async () => {
    const api = await authedCaller(userId);

    // Cotización de referencia para flujo 2 (sin rate explícito en el input).
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1300" } });

    // Tarjeta ARS → crea automáticamente el bucket de pago.
    const { account: visaArs, paymentBucket } = await api.account.createCreditCard({
      name: "Visa ARS",
      currency: "ARS",
    });

    // Categoría ARS fondeada con US$200 de reserva.
    const cat = await api.bucket.create({ name: "Super ARS", currency: "ARS" });
    await api.bucket.fund({ bucketId: cat.id, amount: "200", sourceCurrency: "USD", indicativeRate: "1300" });

    // Capturar slices ANTES del credit_expense.
    const pagoAntes = await bucketSlicesFor(db, paymentBucket.id);
    const catAntes = await bucketSlicesFor(db, cat.id);

    // credit_expense flujo 2: $200.000 contra tarjeta ARS.
    // Consume roundMoney(200000/1300) = 153.8462 USD de reserva de la categoría.
    // La regla de oro lleva ese slice al bucket de pago.
    const mov = await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: visaArs.id,
      bucketId: cat.id,
      amountTo: "200000",
    });

    // Sanidad: el bucket de pago ahora tiene el slice USD.
    const pagoDespuesDeGasto = await bucketSlicesFor(db, paymentBucket.id);
    expect((pagoDespuesDeGasto.reserves["USD"] ?? new Decimal(0)).toString()).toBe("153.8462");

    // Borrar el movimiento.
    await api.movement.delete({ id: mov.id });

    // Verificar que los slices de AMBOS buckets volvieron al estado previo (todo derivado).
    const pagoDespues = await bucketSlicesFor(db, paymentBucket.id);
    const catDespues = await bucketSlicesFor(db, cat.id);

    expect(pagoDespues.firm.toString()).toBe(pagoAntes.firm.toString());
    expect(
      (pagoDespues.reserves["USD"] ?? new Decimal(0)).toString(),
    ).toBe((pagoAntes.reserves["USD"] ?? new Decimal(0)).toString());

    expect(catDespues.firm.toString()).toBe(catAntes.firm.toString());
    expect(
      (catDespues.reserves["USD"] ?? new Decimal(0)).toString(),
    ).toBe((catAntes.reserves["USD"] ?? new Decimal(0)).toString());
  });
});
