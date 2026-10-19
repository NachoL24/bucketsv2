import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { featureHandlers } from "./registry";
import { accountBalanceFor } from "@/server/services/bucket-queries";

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  const [user, other] = await Promise.all([
    db.user.create({ data: { email: "account-feature@example.test", passwordHash: "x" } }),
    db.user.create({ data: { email: "other-account-feature@example.test", passwordHash: "x" } }),
  ]);
  userId = user.id;
  otherUserId = other.id;
});

describe("account feature actions", () => {
  it("creates opening balances through the adjustment movement convention", async () => {
    const handlers = featureHandlers(db, userId);
    const account = await handlers.accountCreate({
      name: "Banco",
      type: "bank",
      currency: "ARS",
      initialBalance: "450.125",
    });

    expect(account.userId).toBe(userId);
    expect((await accountBalanceFor(db, account.id, userId)).toString()).toBe("450.125");
    expect(await db.movement.count({ where: { userId, accountToId: account.id, type: "adjustment" } })).toBe(1);
  });

  it("creates cards with the canonical linked payment bucket", async () => {
    const created = await featureHandlers(db, userId).accountCreateCreditCard({
      name: "Visa",
      currency: "USD",
    });

    expect(created.account.type).toBe("credit_card");
    expect(created.account.userId).toBe(userId);
    expect(created.account.paymentBucketId).toBe(created.paymentBucket.id);
    expect(created.paymentBucket.name).toBe("Pago Visa");
    expect(created.paymentBucket.userId).toBe(userId);
  });

  it("sets a real account balance through a canonical adjustment and returns reconciliation context", async () => {
    const handlers = featureHandlers(db, userId);
    const account = await handlers.accountCreate({ name: "Caja", type: "cash", currency: "ARS" });
    await handlers.accountSetBalance({ id: account.id, targetBalance: "98.75" });

    expect((await accountBalanceFor(db, account.id, userId)).toString()).toBe("98.75");
    const context = await handlers.accountGetReconciliation({ id: account.id });
    expect(context).toMatchObject({ accountId: account.id, currency: "ARS", computedBalance: "98.75" });
    expect(context.lastAdjustment).toMatchObject({ delta: "98.75" });

    const snapshot = await handlers.accountReconcile({
      id: account.id,
      observedBalance: "100",
      observedAt: "2026-10-18T12:00:00.000Z",
      notes: "Extracto",
    });
    expect(snapshot.userId).toBe(userId);
    expect(snapshot.accountId).toBe(account.id);
    expect(snapshot.computedBalance.toString()).toBe("98.75");
    expect(snapshot.difference.toString()).toBe("1.25");
    expect(snapshot.status).toBe("open");
    expect(snapshot.notes).toBe("Extracto");
    expect(await db.movement.count({ where: { userId, accountToId: account.id } })).toBe(1);
  });

  it("rejects foreign IDs and card balance adjustments, and scopes account writes", async () => {
    const ownHandlers = featureHandlers(db, userId);
    const foreign = await db.account.create({
      data: { userId: otherUserId, name: "Privada", type: "bank", currency: "ARS" },
    });
    const card = await ownHandlers.accountCreateCreditCard({ name: "Amex", currency: "ARS" });

    await expect(ownHandlers.accountUpdate({ id: foreign.id, name: "Robada" })).rejects.toThrow("Cuenta no encontrada");
    await expect(ownHandlers.accountArchive({ id: foreign.id })).rejects.toThrow("Cuenta no encontrada");
    await expect(ownHandlers.accountSetBalance({ id: card.account.id, targetBalance: "50" })).rejects.toThrow(
      "solo para cuentas reales",
    );
    await expect(ownHandlers.accountGetReconciliation({ id: foreign.id })).rejects.toThrow("Cuenta no encontrada");
    expect((await db.account.findUniqueOrThrow({ where: { id: foreign.id } })).name).toBe("Privada");
  });

  it("validates account inputs before touching the database", async () => {
    const handlers = featureHandlers(db, userId);
    await expect(handlers.accountCreate({ name: "", type: "bank", currency: "ARS" })).rejects.toThrow();
    await expect(
      handlers.accountCreate({ name: "Bad", type: "credit_card", currency: "ARS" }),
    ).rejects.toThrow();
    await expect(
      handlers.accountReconcile({ id: "not-a-uuid", observedBalance: "-1" }),
    ).rejects.toThrow();
  });
});
