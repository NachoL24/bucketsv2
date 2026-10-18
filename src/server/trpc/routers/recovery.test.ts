import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/router";

async function caller(userId: string) {
  const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
  return appRouter.createCaller(ctx);
}

let userId: string;

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "recoveries@buckets.app", passwordHash: "x" } })).id;
});

describe("recoveries", () => {
  it("lista una recuperación creada por un gasto compartido", async () => {
    const api = await caller(userId);
    const account = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const bucket = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.movement.create({ type: "expense", accountFromId: account.id, amountFrom: "30000", bucketId: bucket.id, bucketAmount: "12000", sharedWith: "Juan" });

    const pending = await api.recovery.list();
    expect(pending).toHaveLength(1);
    expect(pending[0].amount.toString()).toBe("18000");
    expect(pending[0].movement.sharedWith).toBe("Juan");
  });

  it("registra recuperación parcial como ingreso y deja saldo pendiente", async () => {
    const api = await caller(userId);
    const account = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const other = await api.account.create({ name: "Efectivo", type: "cash", currency: "ARS" });
    const bucket = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.movement.create({ type: "expense", accountFromId: account.id, amountFrom: "30000", bucketId: bucket.id, bucketAmount: "12000", sharedWith: "Juan" });
    const recovery = (await api.recovery.list())[0];

    const result = await api.recovery.settle({ clientMutationId: randomUUID(), recoveryId: recovery.id, amount: "7000", accountToId: other.id });
    expect(result.remaining).toBe("11000");
    expect((await api.recovery.list())[0].amount.toString()).toBe("11000");
    expect((await api.account.detail({ id: other.id })).balance).toBe("7000");
    const ledger = await db.contactLedgerEntry.findMany({ orderBy: { createdAt: "asc" } });
    expect(ledger.map((entry) => entry.amount.toString())).toEqual(["18000", "-7000"]);
  });

  it("registra recuperación total y no permite superar el pendiente", async () => {
    const api = await caller(userId);
    const account = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const bucket = await api.bucket.create({ name: "Comida", currency: "ARS" });
    await api.movement.create({ type: "expense", accountFromId: account.id, amountFrom: "30000", bucketId: bucket.id, bucketAmount: "12000", sharedWith: "Juan" });
    const recovery = (await api.recovery.list())[0];
    await expect(api.recovery.settle({ clientMutationId: randomUUID(), recoveryId: recovery.id, amount: "18001", accountToId: account.id })).rejects.toThrow("saldo pendiente");
    await api.recovery.settle({ clientMutationId: randomUUID(), recoveryId: recovery.id, amount: "18000", accountToId: account.id });
    expect(await api.recovery.list()).toHaveLength(0);
  });
});
