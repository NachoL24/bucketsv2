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
  await db.bucket.deleteMany();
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

describe("bucket.create", () => {
  it("crea un bucket monthly con presupuesto y rollover por default", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({
      type: "monthly",
      name: "Supermercado",
      currency: "ARS",
      monthlyBudget: "150000",
    });

    expect(b.type).toBe("monthly");
    expect(b.monthlyBudget?.toString()).toBe("150000");
    expect(b.rollover).toBe("rollover"); // default YNAB-style
  });

  it("crea un goal sin target (fondo abierto)", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({
      type: "goal",
      name: "Fondo de emergencia",
      currency: "USD",
    });

    expect(b.type).toBe("goal");
    expect(b.goalTarget).toBeNull();
  });

  it("crea un reserve", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({
      type: "reserve",
      name: "Alquiler",
      currency: "ARS",
    });
    expect(b.type).toBe("reserve");
  });

  it("rechaza un monthly sin presupuesto", async () => {
    const api = await authedCaller(userId);
    await expect(
      // @ts-expect-error monthly exige monthlyBudget en el input
      api.bucket.create({ type: "monthly", name: "Salidas", currency: "ARS" }),
    ).rejects.toThrow();
  });
});

describe("bucket.list", () => {
  it("devuelve solo los buckets no archivados del usuario", async () => {
    const api = await authedCaller(userId);
    await api.bucket.create({
      type: "reserve",
      name: "Alquiler",
      currency: "ARS",
    });
    await api.bucket.create({
      type: "goal",
      name: "Vacaciones",
      currency: "USD",
    });

    const otherApi = await authedCaller(otherUserId);
    await otherApi.bucket.create({
      type: "reserve",
      name: "Ajeno",
      currency: "ARS",
    });

    const list = await api.bucket.list();
    expect(list).toHaveLength(2);
    expect(list.map((b) => b.name).sort()).toEqual(["Alquiler", "Vacaciones"]);
  });
});

describe("bucket.archive", () => {
  it("archiva un bucket y desaparece del listado", async () => {
    const api = await authedCaller(userId);
    const b = await api.bucket.create({
      type: "reserve",
      name: "Alquiler",
      currency: "ARS",
    });

    await api.bucket.archive({ id: b.id });
    const list = await api.bucket.list();
    expect(list).toHaveLength(0);
  });
});
