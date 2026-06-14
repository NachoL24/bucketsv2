import { describe, it, expect, beforeEach } from "vitest";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { accountBalanceFor } from "@/server/services/balances";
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
