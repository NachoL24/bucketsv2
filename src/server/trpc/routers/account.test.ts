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
