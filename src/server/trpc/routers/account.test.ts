import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { accountBalanceFor } from "@/server/services/bucket-queries";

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

describe("account.create", () => {
  it("crea una cuenta scopeada al usuario autenticado", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });

    expect(acc.id).toBeDefined();
    expect(acc.name).toBe("Galicia");
    expect(acc.type).toBe("bank");
    expect(acc.currency).toBe("ARS");

    const inDb = await db.account.findUniqueOrThrow({ where: { id: acc.id } });
    expect(inDb.userId).toBe(userId);
  });

  it("rechaza crear una tarjeta de crédito por el path genérico", async () => {
    const api = await authedCaller(userId);
    await expect(
      // @ts-expect-error credit_card no está en el enum de input de create (flujo dedicado)
      api.account.create({ name: "Visa", type: "credit_card", currency: "ARS" }),
    ).rejects.toThrow();
  });

  it("crea la cuenta con saldo inicial vía movimiento adjustment", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
      initialBalance: "50000",
    });

    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("50000");
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(1);
    expect(movs[0]!.type).toBe("adjustment");

    // El saldo inicial cae en "Para asignar" (no toca buckets).
    const ov = await api.overview.get();
    const ars = ov.toAssign.find((t) => t.currency === "ARS");
    expect(ars?.amount).toBe("50000");
  });

  it("sin saldo inicial no crea ningún movimiento", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(0);
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("0");
  });

  it("saldo inicial 0 no crea movimiento", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Efectivo",
      type: "cash",
      currency: "ARS",
      initialBalance: "0",
    });
    const movs = await db.movement.findMany({ where: { accountToId: acc.id } });
    expect(movs).toHaveLength(0);
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("0");
  });

  it("rechaza saldo inicial negativo", async () => {
    const api = await authedCaller(userId);
    await expect(
      api.account.create({
        name: "Galicia",
        type: "bank",
        currency: "ARS",
        initialBalance: "-100",
      }),
    ).rejects.toThrow();
  });
});

describe("account.list", () => {
  it("devuelve solo las cuentas no archivadas del usuario", async () => {
    const api = await authedCaller(userId);
    await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.account.create({ name: "MP", type: "wallet", currency: "ARS" });

    // Cuenta de otro usuario: nunca debe filtrarse.
    const otherApi = await authedCaller(otherUserId);
    await otherApi.account.create({ name: "Brubank", type: "bank", currency: "ARS" });

    const list = await api.account.list();
    expect(list).toHaveLength(2);
    expect(list.map((a) => a.name).sort()).toEqual(["Galicia", "MP"]);
  });
});

describe("account.update", () => {
  it("renombra una cuenta propia", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });

    const updated = await api.account.update({
      id: acc.id,
      name: "Galicia Caja de Ahorro",
    });
    expect(updated.name).toBe("Galicia Caja de Ahorro");
  });

  it("no permite tocar la cuenta de otro usuario (NOT_FOUND)", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });

    const otherApi = await authedCaller(otherUserId);
    await expect(
      otherApi.account.update({ id: acc.id, name: "hack" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("account.archive", () => {
  it("archiva una cuenta y desaparece del listado", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });

    await api.account.archive({ id: acc.id });
    const list = await api.account.list();
    expect(list).toHaveLength(0);
  });
});

describe("account.setBalance", () => {
  async function bankWith(api: Awaited<ReturnType<typeof authedCaller>>, amount: string) {
    return api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
      initialBalance: amount,
    });
  }

  it("sube el saldo al monto real (delta positivo)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await api.account.setBalance({ id: acc.id, targetBalance: "1500" });
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("1500");
  });

  it("baja el saldo al monto real (delta negativo)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await api.account.setBalance({ id: acc.id, targetBalance: "700" });
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("700");
  });

  it("rechaza si el saldo ya coincide", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    await expect(
      api.account.setBalance({ id: acc.id, targetBalance: "1000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("no permite ajustar la cuenta de otro usuario (NOT_FOUND)", async () => {
    const api = await authedCaller(userId);
    const acc = await bankWith(api, "1000");
    const otherApi = await authedCaller(otherUserId);
    await expect(
      otherApi.account.setBalance({ id: acc.id, targetBalance: "5000" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rechaza ajustar una tarjeta de crédito", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    await expect(
      api.account.setBalance({ id: card.id, targetBalance: "5000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("account.detail", () => {
  it("retorna cuenta, saldo cero y sin movimientos", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });

    const d = await api.account.detail({ id: acc.id });

    expect(d.name).toBe("Galicia");
    expect(d.type).toBe("bank");
    expect(d.currency).toBe("ARS");
    expect(d.balance).toBe("0");
    expect(d.movements).toHaveLength(0);
  });

  it("income: monto positivo, sin contraparte", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    await api.movement.create({ type: "income", accountToId: acc.id, amountTo: "5000", description: "Sueldo" });

    const d = await api.account.detail({ id: acc.id });

    expect(d.balance).toBe("5000");
    expect(d.movements).toHaveLength(1);
    const m = d.movements[0]!;
    expect(m.type).toBe("income");
    expect(m.amount).toBe("5000");
    expect(m.currency).toBe("ARS");
    expect(m.description).toBe("Sueldo");
    expect(m.counterpartAccountName).toBeNull();
    expect(m.counterpartBucketName).toBeNull();
  });

  it("expense: monto negativo, incluye nombre del bucket", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "5000" });
    const bucket = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: bucket.id, amount: "2000" });
    await api.movement.create({ type: "expense", accountFromId: acc.id, amountFrom: "300", bucketId: bucket.id });

    const d = await api.account.detail({ id: acc.id });

    const expense = d.movements.find((m) => m.type === "expense")!;
    expect(expense.amount).toBe("-300");
    expect(expense.currency).toBe("ARS");
    expect(expense.counterpartBucketName).toBe("Super");
    expect(expense.counterpartAccountName).toBeNull();
  });

  it("transfer: contrapartes correctas en ambos extremos", async () => {
    const api = await authedCaller(userId);
    const from = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    const to = await api.account.create({ name: "Brubank", type: "wallet", currency: "ARS" });
    await api.movement.create({ type: "transfer", accountFromId: from.id, accountToId: to.id, amount: "2000" });

    const fromDetail = await api.account.detail({ id: from.id });
    const outbound = fromDetail.movements.find((m) => m.type === "transfer")!;
    expect(outbound.amount).toBe("-2000");
    expect(outbound.counterpartAccountName).toBe("Brubank");

    const toDetail = await api.account.detail({ id: to.id });
    const inbound = toDetail.movements.find((m) => m.type === "transfer")!;
    expect(inbound.amount).toBe("2000");
    expect(inbound.counterpartAccountName).toBe("Galicia");
  });

  it("credit_payment: signo correcto en cuenta real y en la tarjeta", async () => {
    const api = await authedCaller(userId);
    const real = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    const { account: card } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });
    const category = await api.bucket.create({ name: "Super", currency: "ARS" });
    await api.bucket.fund({ bucketId: category.id, amount: "5000" });
    await api.movement.create({ type: "credit_expense", accountToId: card.id, bucketId: category.id, amountTo: "1000" });
    await api.movement.create({ type: "credit_payment", accountFromId: real.id, accountToId: card.id, amount: "1000" });

    const realDetail = await api.account.detail({ id: real.id });
    const payment = realDetail.movements.find((m) => m.type === "credit_payment")!;
    expect(payment.amount).toBe("-1000");
    expect(payment.counterpartAccountName).toBe("Visa");

    const cardDetail = await api.account.detail({ id: card.id });
    const cardPayment = cardDetail.movements.find((m) => m.type === "credit_payment")!;
    expect(cardPayment.amount).toBe("-1000");
    expect(cardPayment.counterpartAccountName).toBe("Galicia");
  });

  it("lanza NOT_FOUND para cuenta de otro usuario", async () => {
    const otherApi = await authedCaller(otherUserId);
    const acc = await otherApi.account.create({ name: "Ajena", type: "bank", currency: "ARS" });

    const api = await authedCaller(userId);
    await expect(api.account.detail({ id: acc.id })).rejects.toThrow("Cuenta no encontrada");
  });

  it("lanza NOT_FOUND para cuenta archivada", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Vieja", type: "bank", currency: "ARS" });
    await api.account.archive({ id: acc.id });

    await expect(api.account.detail({ id: acc.id })).rejects.toThrow("Cuenta no encontrada");
  });
});

describe("account.getReconciliation", () => {
  it("retorna saldo computado y lastAdjustment null cuando no hay ajustes", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    // Un ingreso no es un adjustment.
    await api.movement.create({ type: "income", accountToId: acc.id, amountTo: "5000" });

    const r = await api.account.getReconciliation({ id: acc.id });

    expect(r.computedBalance).toBe("5000");
    expect(r.currency).toBe("ARS");
    expect(r.lastAdjustment).toBeNull();
  });

  it("retorna lastAdjustment con la fecha y descripción del ajuste más reciente", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });
    await api.account.setBalance({ id: acc.id, targetBalance: "12000" });

    const r = await api.account.getReconciliation({ id: acc.id });

    expect(r.computedBalance).toBe("12000");
    expect(r.lastAdjustment).not.toBeNull();
    expect(r.lastAdjustment!.occurredAt).toBeDefined();
  });

  it("lanza NOT_FOUND para cuenta archivada", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Vieja", type: "bank", currency: "ARS" });
    await api.account.archive({ id: acc.id });

    await expect(api.account.getReconciliation({ id: acc.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lanza NOT_FOUND para cuenta de otro usuario", async () => {
    const otherApi = await authedCaller(otherUserId);
    const acc = await otherApi.account.create({ name: "Ajena", type: "bank", currency: "ARS" });

    const api = await authedCaller(userId);
    await expect(api.account.getReconciliation({ id: acc.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lanza BAD_REQUEST para tarjeta de crédito", async () => {
    const api = await authedCaller(userId);
    const { account: card } = await api.account.createCreditCard({ name: "Visa", currency: "ARS" });

    await expect(api.account.getReconciliation({ id: card.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("guarda saldo observado y marca resolved cuando coincide", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });

    const snapshot = await api.account.reconcile({ id: acc.id, observedBalance: "10000", notes: "Cierre bancario" });

    expect(snapshot.status).toBe("resolved");
    expect(snapshot.difference.toString()).toBe("0");
    expect((await api.account.getReconciliation({ id: acc.id })).latestBankSnapshot?.status).toBe("resolved");
  });

  it("guarda diferencia abierta sin alterar el saldo calculado", async () => {
    const api = await authedCaller(userId);
    const acc = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS", initialBalance: "10000" });

    const snapshot = await api.account.reconcile({ id: acc.id, observedBalance: "12500" });

    expect(snapshot.status).toBe("open");
    expect(snapshot.difference.toString()).toBe("2500");
    expect((await api.account.detail({ id: acc.id })).balance).toBe("10000");
  });
});
