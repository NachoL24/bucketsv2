import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketSlicesFor } from "./bucket-queries";
import { bucketDetailForUser } from "./details";
import { createMovement } from "./movements";
import { getOverview } from "./overview";
import { budgetMonthCloseRevision, persistBudgetMonthClose } from "./budget-month-close-confirmation";
import { summarizeSpendableBudget } from "./spendable-budget";

beforeEach(resetDb);

describe("monthly close receipts in PostgreSQL", () => {
  it("moves the carried budget allocation once without rewriting cash or new-month spending", async () => {
    const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "synthetic", timezone: "UTC" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Test bank", type: "bank", currency: "ARS" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Test groceries", currency: "ARS" } });
    const emergency = await db.bucket.create({ data: { userId: user.id, name: "Protected", currency: "ARS" } });
    const month = "2024-11";
    const periodStart = new Date("2024-11-01T00:00Z");
    const cutoff = new Date("2024-12-01T00:00Z");
    await db.bucketPeriod.createMany({ data: [
      { bucketId: bucket.id, periodStart, allocated: "100" },
      { bucketId: emergency.id, periodStart, allocated: "30" },
    ] });
    await createMovement(db, user.id, {
      type: "income", accountToId: account.id, amountTo: "300", occurredAt: new Date("2024-11-05T12:00Z"),
    });
    await createMovement(db, user.id, {
      type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "20", occurredAt: cutoff,
    });
    const protect = { protectedBuckets: [{ bucketId: emergency.id }], protectedAccountIds: [] };
    const before = await getOverview(db, user.id);
    expect(summarizeSpendableBudget(before, [], protect)).toMatchObject({ totalSpendableArs: "250", toAssignArs: "170" });

    const candidate = {
      currency: "ARS" as const, cutoff, blockers: [], stateFingerprint: "synthetic-only",
      snapshot: { offsets: [{ bucketId: bucket.id, currency: "ARS", amount: "-100" }] },
    };
    const choiceKey = "synthetic";
    const input = { month, choiceKey, previewHash: budgetMonthCloseRevision(user.id, month, choiceKey, candidate) };
    const apply = () => persistBudgetMonthClose(db, user.id, input, async () => candidate);
    const [first, replay] = await Promise.all([apply(), apply()]);
    expect(first).toEqual(replay);
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(1);
    const after = await getOverview(db, user.id);
    expect(after.accounts).toEqual(before.accounts);
    expect(await db.movement.count({ where: { userId: user.id } })).toBe(2);
    expect(after.buckets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: emergency.id, available: "30" }),
      expect.objectContaining({ id: bucket.id, available: "-20" }),
    ]));
    expect((await bucketSlicesFor(db, bucket.id, user.id)).firm.toFixed()).toBe("-20");
    expect((await bucketDetailForUser(db, user.id, bucket.id)).available).toBe("-20");
    expect(summarizeSpendableBudget(after, [], protect)).toMatchObject({
      totalSpendableArs: "250", toAssignArs: "250",
    });
  });
});
