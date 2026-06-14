import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketAvailableFor } from "@/server/services/balances";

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
