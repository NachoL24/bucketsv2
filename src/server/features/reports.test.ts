import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { createCreditCard } from "@/server/services/credit-cards";
import { financialReports } from "./reports";
import { searchMovements } from "./history";
let userId: string, ars: string, usd: string, bucketId: string;
beforeEach(async () => {
  await resetDb();
  userId = (
    await db.user.create({
      data: { email: "synthetic-reports@example.test", passwordHash: "x" },
    })
  ).id;
  ars = (
    await db.account.create({
      data: { userId, name: "Synthetic ARS", currency: "ARS", type: "bank" },
    })
  ).id;
  usd = (
    await db.account.create({
      data: { userId, name: "Synthetic USD", currency: "USD", type: "bank" },
    })
  ).id;
  bucketId = (
    await db.bucket.create({
      data: { userId, name: "Super", currency: "ARS", monthlyTarget: "100" },
    })
  ).id;
});
describe("canonical financial reports", () => {
  it("excludes transfers, exchanges, settlements and adjustments; uses own shared costs and card debt", async () => {
    const at = "2026-01-15T15:00:00Z",
      before = "2025-12-20T15:00:00Z";
    await createMovement(db, userId, {
      type: "income",
      accountToId: ars,
      amountTo: "1000",
      occurredAt: before,
    });
    await createMovement(db, userId, {
      type: "income",
      accountToId: usd,
      amountTo: "5",
      occurredAt: before,
    });
    const other = await db.account.create({
      data: {
        userId,
        name: "Archived synthetic",
        currency: "ARS",
        type: "bank",
      },
    });
    await createMovement(db, userId, {
      type: "transfer",
      accountFromId: ars,
      accountToId: other.id,
      amount: "200",
      occurredAt: at,
    });
    await db.account.update({
      where: { id: other.id },
      data: { archivedAt: new Date() },
    });
    await createMovement(db, userId, {
      type: "expense",
      accountFromId: ars,
      amountFrom: "100",
      bucketId,
      bucketAmount: "60",
      sharedWith: "Synthetic Cami",
      occurredAt: at,
    });
    const contact = await db.contact.findFirstOrThrow({ where: { userId } });
    await createMovement(db, userId, {
      type: "contact_expense",
      contactId: contact.id,
      bucketId,
      amount: "100",
      bucketAmount: "25",
      occurredAt: at,
    });
    const card = await createCreditCard(db, userId, {
      name: "Synthetic Visa USD",
      currency: "USD",
    });
    const usdBucket = await db.bucket.create({
      data: { userId, name: "USD category", currency: "USD" },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: usdBucket.id,
        periodStart: new Date("2026-01-01"),
        allocated: "20",
        sourceCurrency: "USD",
      },
    });
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: card.account.id,
      bucketId: usdBucket.id,
      amountTo: "30",
      bucketAmount: "20",
      sharedWith: "Synthetic Cami",
      occurredAt: at,
    });
    await createMovement(db, userId, {
      type: "exchange",
      accountFromId: ars,
      accountToId: usd,
      amountFrom: "100",
      amountTo: "1",
      occurredAt: at,
    });
    await createMovement(db, userId, {
      type: "credit_payment",
      accountFromId: usd,
      accountToId: card.account.id,
      amount: "2",
      occurredAt: at,
    });
    const report = await financialReports(db, userId, {
      start: "2026-01-01",
      end: "2026-03-31",
      fxRateUsdArs: "1000",
    });
    expect(report.totals).toEqual([
      { currency: "ARS", income: "0", expenses: "85", net: "-85" },
      { currency: "USD", income: "0", expenses: "20", net: "-20" },
    ]);
    expect(report.worth[0].byCurrency).toEqual([
      { currency: "ARS", amount: "800" },
      { currency: "USD", amount: "-24" },
    ]);
    expect(report.worth[0].convertedArs).toBe("-23200");
    const trend = report.bucketTrends.find(
      (t) => t.bucketId === bucketId && t.currency === "ARS",
    )!;
    expect(trend.target).toBe("100");
    expect(trend.points.map((p) => p.movingAverage)).toEqual([
      "85",
      "42.5",
      "28.3333",
    ]);
    expect(
      (
        await searchMovements(db, userId, {
          start: "2026-01-01",
          end: "2026-03-31",
          financialFlow: "expense",
        })
      ).count,
    ).toBe(3);
  });
  it("does not fabricate conversion or include another user, and validates periods", async () => {
    const other = await db.user.create({
      data: { email: "other-reports@example.test", passwordHash: "x" },
    });
    await db.movement.create({
      data: {
        userId: other.id,
        type: "income",
        amountTo: "999",
        currencyTo: "USD",
        occurredAt: new Date("2026-01-15T12:00:00Z"),
      },
    });
    const report = await financialReports(db, userId, {
      start: "2026-01-01",
      end: "2026-02-28",
    });
    expect(report.totals.every((r) => r.income === "0")).toBe(true);
    expect(report.worth.every((r) => r.convertedArs === null)).toBe(true);
    await expect(
      financialReports(db, userId, { start: "2026-02-01", end: "2026-01-01" }),
    ).rejects.toThrow();
  });
});

it("drills down using the expense currency when its budget bucket has another currency", async () => {
  await createMovement(db, userId, { type: "expense", accountFromId: usd, amountFrom: "2", bucketId, rate: "1000", occurredAt: "2026-01-15T12:00:00Z" });
  const period = { start: "2026-01-01", end: "2026-01-31", financialFlow: "expense" as const };
  expect((await searchMovements(db, userId, { ...period, currency: "ARS" })).count).toBe(0);
  const dollarRows = await searchMovements(db, userId, { ...period, currency: "USD" });
  expect(dollarRows.rows[0].ownAmount).toBe("2"); expect(dollarRows.rows[0].ownCurrency).toBe("USD");
});
