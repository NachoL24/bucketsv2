import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createCreditCard } from "./credit-cards";
import { createMovement } from "./movements";
import { previewBudgetResetNow } from "./budget-reset-now-candidate";

beforeEach(resetDb);

describe("exact budget restart preview", () => {
  it("releases only uncommitted funds and ignores future activity without changing the database", async () => {
    const user = await db.user.create({ data: { email: "projection@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const account = await db.account.create({ data: {
      userId: user.id, name: "Test bank", type: "bank", currency: "ARS", createdAt: new Date("2024-10-01T00:00Z"),
    } });
    const { account: card } = await createCreditCard(db, user.id, { name: "Test card", currency: "ARS" });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Ordinary", currency: "ARS", createdAt: new Date("2024-10-01T00:00Z") } });
    const emergency = await db.bucket.create({ data: { userId: user.id, name: "Protected", currency: "ARS", createdAt: new Date("2024-10-01T00:00Z") } });
    const periodStart = new Date("2024-11-01T00:00Z");
    await db.bucketPeriod.createMany({ data: [
      { bucketId: bucket.id, periodStart, allocated: "100" },
      { bucketId: emergency.id, periodStart, allocated: "30" },
    ] });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "500",
      occurredAt: "2024-11-05T12:00:00.000Z" });
    await db.movement.create({ data: { userId: user.id, type: "credit_expense", accountToId: card.id,
      currencyTo: "ARS", amountTo: "40", occurredAt: new Date("2024-11-20T00:00Z") } });
    await db.installmentSeries.create({ data: { userId: user.id, cardId: card.id, bucketId: bucket.id, currency: "ARS",
      description: "Synthetic installment", total: "50", count: 1,
      items: { create: { number: 1, dueDate: new Date("2024-12-23T00:00Z"), amount: "50" } },
    } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "1000",
      occurredAt: "2024-12-09T12:00:00.000Z" });
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, allocated: "200",
      periodStart: new Date("2025-01-01T00:00Z") } });
    const result = await previewBudgetResetNow(db, user.id, {
      protectedAccountIds: [], protectedBuckets: [{ bucketId: emergency.id }],
    }, new Date("2024-12-08T12:00Z"));
    expect(result.status).toBe("READY_FOR_REVIEW");
    if (result.status === "MISSING_BUDGET_REFERENCE") throw new Error("unexpected missing FX");
    expect(result.before.close).toMatchObject({ toAssignBefore: "330", toAssignAfter: "380" });
    expect(result.after.close).toMatchObject({ toAssignBefore: "380" });
    expect(result.before.carried).toEqual(result.after.carried);
    expect(result.before.carried).toMatchObject({ protected: "30", postedCardDebt: "40", plannedInstallments: "50" });
    expect(result.offsets).toEqual([{ bucketId: bucket.id, currency: "ARS", amount: "-50" }]);
    expect(result.retained[bucket.id]).toEqual({ ARS: "50" });
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.movement.count({ where: { userId: user.id } })).toBe(3);
  });
});
