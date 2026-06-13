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

describe("overview.get", () => {
  it("devuelve cuentas y buckets con balances (string) y marca el bucket de pago", async () => {
    const api = await authedCaller(userId);
    const bank = await api.account.create({ name: "Galicia", type: "bank", currency: "ARS" });
    const { account: card, paymentBucket } = await api.account.createCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const cat = await api.bucket.create({
      type: "monthly",
      name: "Super",
      currency: "ARS",
      monthlyBudget: "100000",
    });

    await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "5000" });
    await api.movement.create({
      type: "credit_expense",
      accountToId: card.id,
      bucketId: cat.id,
      amountTo: "2000",
    });

    const ov = await api.overview.get();

    const bankRow = ov.accounts.find((a) => a.id === bank.id)!;
    const cardRow = ov.accounts.find((a) => a.id === card.id)!;
    expect(bankRow.balance).toBe("5000");
    expect(cardRow.balance).toBe("2000"); // deuda

    const catRow = ov.buckets.find((b) => b.id === cat.id)!;
    const reserveRow = ov.buckets.find((b) => b.id === paymentBucket.id)!;
    expect(catRow.balance).toBe("-2000");
    expect(catRow.monthlyBudget).toBe("100000");
    expect(catRow.isPaymentBucket).toBe(false);
    expect(reserveRow.balance).toBe("2000");
    expect(reserveRow.isPaymentBucket).toBe(true);
  });
});
