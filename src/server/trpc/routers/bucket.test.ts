import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";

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
