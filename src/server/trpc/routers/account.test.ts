import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({
    session: { user: { id: userId }, expires: "2099-01-01" },
  });
  return appRouter.createCaller(ctx);
}

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await db.account.deleteMany();
  await db.user.deleteMany();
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
