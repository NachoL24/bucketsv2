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
});
