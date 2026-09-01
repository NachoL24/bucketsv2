import { beforeEach, describe, expect, it } from "vitest";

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

describe("movement.create idempotency", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("returns the existing movement when the same client mutation is retried", async () => {
    const user = await db.user.create({
      data: { email: "idempotency@buckets.app", passwordHash: "x" },
    });
    const api = await authedCaller(user.id);
    const account = await api.account.create({
      name: "Galicia",
      type: "bank",
      currency: "ARS",
    });
    const clientMutationId = "offline-command-00000000-0000-0000-0000-000000000001";
    const input = {
      type: "income" as const,
      accountToId: account.id,
      amountTo: "1000",
      clientMutationId,
    };

    const first = await api.movement.create(input);
    const retry = await api.movement.create(input);
    const movements = await api.movement.list();

    expect(retry.id).toBe(first.id);
    expect(movements).toHaveLength(1);
  });
});
