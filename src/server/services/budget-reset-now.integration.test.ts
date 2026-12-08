import { handleToolCall } from "@/server/mcp/tools";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createCreditCard } from "./credit-cards";
import { createMovement } from "./movements";
import { previewBudgetResetNow } from "./budget-reset-now-candidate";
import { confirmBudgetResetNow, quoteBudgetResetNow } from "./budget-reset-now-confirmation";
import { getOverview } from "./overview";
import { convertReservation } from "./reservations";
import { bucketDetailForUser } from "./details";
import { bucketSlicesFor } from "./bucket-queries";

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
    if (result.status !== "READY_FOR_REVIEW") throw new Error("unexpected missing FX");
    expect(result.before.close).toMatchObject({ toAssignBefore: "330", toAssignAfter: "380" });
    expect(result.after.close).toMatchObject({ toAssignBefore: "380" });
    expect(result.before.carried).toEqual(result.after.carried);
    expect(result.before.carried).toMatchObject({ protected: "30", postedCardDebt: "40", plannedInstallments: "50" });
    expect(result.offsets).toEqual([{ bucketId: bucket.id, currency: "ARS", amount: "-50" }]);
    expect(result.retained[bucket.id]).toEqual({ ARS: "50" });
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.movement.count({ where: { userId: user.id } })).toBe(3);
  });

  it("retains only the necessary native amount rounded up for a cross-currency installment", async () => {
    const user = await db.user.create({ data: {
      email: "rounding@test.invalid", passwordHash: "synthetic", timezone: "UTC", fxRateUsdArs: "1600",
    } });
    const at = new Date("2024-12-08T12:00Z");
    const account = await db.account.create({ data: { userId: user.id, name: "Dollar account", type: "bank", currency: "USD" } });
    const { account: card } = await createCreditCard(db, user.id, { name: "Synthetic ARS card", currency: "ARS" });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Synthetic installment", currency: "ARS" } });
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, periodStart: new Date("2024-11-01T00:00Z"),
      sourceCurrency: "USD", allocated: "300", indicativeRate: "1600" } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "400", occurredAt: "2024-11-10T12:00:00.000Z" });
    await db.installmentSeries.create({ data: { userId: user.id, cardId: card.id, bucketId: bucket.id, currency: "ARS",
      description: "Synthetic installment", total: "390050", count: 1,
      items: { create: { number: 1, dueDate: new Date("2024-12-23T00:00Z"), amount: "390050" } },
    } });
    const protection = { protectedAccountIds: [], protectedBuckets: [] };
    const result = await previewBudgetResetNow(db, user.id, protection, at);
    expect(result.status).toBe("READY_FOR_REVIEW");
    if (result.status !== "READY_FOR_REVIEW") throw new Error("expected a safe rounding adjustment");
    expect(result.retained[bucket.id]).toEqual({ USD: "243.7813" });
    expect(result.before.close.toAssignAfter).toBe("249950");
    expect(result.after.close.toAssignBefore).toBe("249949.92");
    expect(result.before.carried).toEqual(result.after.carried);
    const quote = await quoteBudgetResetNow(db, user.id, protection, at);
    await confirmBudgetResetNow(db, user.id, { protection, revision: quote.revision, quotedAt: quote.quotedAt, confirm: true }, at);
    expect((await bucketSlicesFor(db, bucket.id, user.id)).reserves.USD?.toFixed()).toBe("243.7813");
  });

  it("rejects stale quotes, applies once on concurrent retry, and keeps activity after the adjustment", async () => {
    const user = await db.user.create({ data: { email: "restart@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Ordinary", currency: "ARS" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Bank", type: "bank", currency: "ARS" } });
    const protection = { protectedAccountIds: [], protectedBuckets: [] };
    const at = new Date("2024-12-08T12:00Z");
    const before = new Date(+at - 1);
    const quoteAt = new Date(+at + 100);
    const confirmAt = new Date(+at + 200);
    const periodStart = new Date("2024-12-01T00:00Z");
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, periodStart, allocated: "100" } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "300", occurredAt: before.toISOString() });
    const quote = await quoteBudgetResetNow(db, user.id, protection, at);
    expect(quote.revision).toMatch(/^[a-f0-9]{64}$/);
    await createMovement(db, user.id, {
      type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "15", occurredAt: quoteAt.toISOString(),
    });
    const confirmedInput = (input: typeof quote) => ({
      protection, revision: input.revision, quotedAt: input.quotedAt, confirm: true,
    });
    await expect(confirmBudgetResetNow(db, user.id, confirmedInput(quote), confirmAt)).rejects.toMatchObject({ code: "CONFLICT" });
    const fresh = await quoteBudgetResetNow(db, user.id, protection, quoteAt);
    const accountsBefore = (await getOverview(db, user.id)).accounts;
    const [first, retry] = await Promise.all([
      confirmBudgetResetNow(db, user.id, confirmedInput(fresh), confirmAt),
      confirmBudgetResetNow(db, user.id, confirmedInput(fresh), confirmAt),
    ]);
    expect(first).toEqual(retry);
    expect(await db.budgetReset.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
    const applied = await getOverview(db, user.id);
    expect(applied.accounts).toEqual(accountsBefore);
    expect(fresh.status === "READY_FOR_REVIEW" && fresh.nativeCash.after).toEqual(applied.toAssign);
    expect((await bucketSlicesFor(db, bucket.id, user.id)).firm.toFixed()).toBe("0");

    await expect(createMovement(db, user.id, {
      type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "10",
      occurredAt: new Date(+confirmAt - 1).toISOString(),
    })).rejects.toThrow(/anterior al reinicio|budget_reset_history_guard/);
    await expect(db.bucketPeriod.create({
      data: { bucketId: bucket.id, periodStart: new Date("2024-11-01T00:00Z"), allocated: "1" },
    })).rejects.toThrow(/anterior al reinicio|budget_reset_history_guard/);
    // It isn't a bank/account closure; unrelated imported deposits still work.
    await createMovement(db, user.id, {
      type: "income", accountToId: account.id, amountTo: "1", occurredAt: before.toISOString(),
    });
    await db.bucketPeriod.updateMany({ where: { bucketId: bucket.id }, data: { allocated: "120" } });
    await createMovement(db, user.id, { type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "3",
      occurredAt: new Date(+confirmAt + 1000).toISOString() });
    const detail = await bucketDetailForUser(db, user.id, bucket.id);
    expect(detail.available).toBe("17");
    expect(detail.history[0]).toMatchObject({ month: "2024-12-01", spent: "18", available: "17", restartAdjustment: "-85" });
    expect(detail.history[0].openingAdjustment).toBeUndefined();
  });


  it("prevents deleting a restarted envelope with only current-month funding", async () => {
    const user = await db.user.create({ data: {
      email: "restart-delete@test.invalid", passwordHash: "synthetic", timezone: "UTC",
    } });
    const account = await db.account.create({ data: { userId: user.id, name: "Synthetic bank", type: "bank", currency: "ARS" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Restarted envelope", currency: "ARS" } });
    await db.bucketPeriod.create({ data: {
      bucketId: bucket.id, periodStart: new Date("2024-12-01T00:00Z"), allocated: "80",
    } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "300", occurredAt: "2024-12-05T00:00Z" });
    const protection = { protectedAccountIds: [], protectedBuckets: [] };
    const at = new Date("2024-12-08T12:00Z");
    const quote = await quoteBudgetResetNow(db, user.id, protection, at);
    expect(quote.revision).toMatch(/^[a-f0-9]{64}$/);
    await confirmBudgetResetNow(db, user.id, { protection, revision: quote.revision, quotedAt: quote.quotedAt, confirm: true }, at);
    const overview = await getOverview(db, user.id);
    await expect(db.bucket.delete({ where: { id: bucket.id } })).rejects.toThrow(/incluido en un reinicio|budget_reset_history_guard/);
    expect((await getOverview(db, user.id)).toAssign).toEqual(overview.toAssign);
    expect(await db.bucketPeriod.count({ where: { bucketId: bucket.id } })).toBe(1);
    const unrelated = await db.bucket.create({ data: { userId: user.id, name: "New envelope", currency: "ARS" } });
    await expect(db.bucket.delete({ where: { id: unrelated.id } })).resolves.toMatchObject({ id: unrelated.id });
  });

  it("uses the same preview and receipt in web and MCP and rejects read-scope writes", async () => {
    const user = await db.user.create({ data: { email: "restart-parity@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Bank", type: "bank", currency: "ARS" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Ordinary", currency: "ARS" } });
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, periodStart: new Date("2024-12-01T00:00Z"), allocated: "90" } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "100", occurredAt: "2024-12-05T00:00:00Z" });
    const ctx = await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } });
    const userApi = appRouter.createCaller(ctx);
    const protection = { protectedAccountIds: [], protectedBuckets: [] };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2024-12-08T12:30:00Z"));
    try {
      const web = await userApi.overview.quoteBudgetResetNow(protection);
      const mcp = await handleToolCall(db, user.id, "preview_budget_reset_now", protection, ["buckets:read"]);
      expect(mcp).toEqual(web);
      if (!web.revision) throw new Error("missing revision");
      const input = { protection, quotedAt: web.quotedAt, revision: web.revision, confirm: true as const };
      await expect(handleToolCall(db, user.id, "confirm_budget_reset_now", input, ["buckets:read"])).rejects.toThrow(/write/);
      expect(await db.budgetReset.count({ where: { userId: user.id } })).toBe(0);
      const result = await userApi.overview.confirmBudgetResetNow(input);
      expect(await handleToolCall(db, user.id, "confirm_budget_reset_now", input, ["buckets:write"])).toEqual(result);
    } finally {
      vi.useRealTimers();
    }
  });


  it("cannot convert reserve funds released by a completed adjustment", async () => {
    const user = await db.user.create({ data: { email: "restart-fx@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Ordinary", currency: "ARS" } });
    const [from, to] = await Promise.all([
      db.account.create({ data: { userId: user.id, name: "USD", type: "bank", currency: "USD" } }),
      db.account.create({ data: { userId: user.id, name: "ARS", type: "bank", currency: "ARS" } }),
    ]);
    const periodStart = new Date("2024-12-01T00:00Z");
    const cutoff = new Date("2024-12-08T12:00Z");
    await db.bucketPeriod.create({ data: { bucketId: bucket.id, periodStart, sourceCurrency: "USD", allocated: "90", indicativeRate: "1600" } });
    await db.budgetReset.create({ data: {
      userId: user.id, month: "2024-12", cutoff, currency: "ARS",
      formatVersion: 1, previewHash: "a".repeat(64),
      snapshot: { offsets: [{ bucketId: bucket.id, currency: "USD", amount: "-80" }], referenceRate: "1600" },
    } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2024-12-08T12:30:00Z"));
    try {
      await expect(convertReservation(db, user.id, {
        bucketId: bucket.id, sourceCurrency: "USD", amount: "20", rate: "1600", fromAccountId: from.id, toAccountId: to.id,
      })).rejects.toThrow(/convertir más/);
      expect(await db.movement.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });


  it("shows both the unified figure and the exact native cash change for a deficit", async () => {
    const user = await db.user.create({ data: { email: "restart-deficit@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Bank", type: "bank", currency: "ARS" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Ordinary", currency: "ARS" } });
    await createMovement(db, user.id, { type: "income", accountToId: account.id, amountTo: "100", occurredAt: "2024-12-03T00:00:00Z" });
    await createMovement(db, user.id, { type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "90", occurredAt: "2024-12-04T00:00:00Z" });
    const result = await previewBudgetResetNow(db, user.id, { protectedAccountIds: [], protectedBuckets: [] }, new Date("2024-12-08T12:00Z"));
    if (result.status !== "READY_FOR_REVIEW") throw new Error("unexpected blocked reset");
    expect(result.before.close.toAssignBefore).toBe("10");
    expect(result.after.close.toAssignBefore).toBe("10");
    expect(result.nativeCash).toEqual({
      before: [{ currency: "ARS", amount: "100" }],
      after: [{ currency: "ARS", amount: "10" }],
    });
    expect(result.details[0]).toMatchObject({
      balanceBefore: "-90", balanceAfter: "0", nativeAdjustments: [{ currency: "ARS", amount: "90" }],
    });
  });

});
