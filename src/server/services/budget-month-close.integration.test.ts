import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleToolCall } from "@/server/mcp/tools";
import { attributeFixedBudgetReleases, readActiveFixedBudgetAllocations } from "./fixed-budget-funding";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { bucketSlicesFor } from "./bucket-queries";
import { bucketDetailForUser } from "./details";
import { createMovement } from "./movements";
import { createCreditCard } from "./credit-cards";
import { readBudgetMonthCloseCandidate, readBudgetMonthCloseLedgerRevision } from "./budget-month-close-candidate";
import { getOverview } from "./overview";
import { budgetMonthCloseRevision, persistBudgetMonthClose } from "./budget-month-close-confirmation";
import { summarizeSpendableBudget } from "./spendable-budget";

beforeEach(resetDb);

describe("monthly close receipts in PostgreSQL", () => {
  it("groups web and MCP funding with spending in the owner's month at a time-zone boundary", async () => {
    const instant = "2024-12-01T01:00:00.000Z";
    const user = await db.user.create({ data: { email: "funding-boundary@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Groceries", currency: "ARS" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Bank", type: "bank", currency: "ARS" } });
    const ctx = await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instant));
    try {
      await appRouter.createCaller(ctx).bucket.fund({ bucketId: bucket.id, amount: "30" });
      await handleToolCall(db, user.id, "fund_bucket", { bucketId: bucket.id, amount: "20" });
      await createMovement(db, user.id, {
        type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "10", occurredAt: instant,
      });
    } finally {
      vi.useRealTimers();
    }
    expect((await bucketDetailForUser(db, user.id, bucket.id)).history).toMatchObject([
      { month: "2024-12-01", allocated: "50", spent: "10", available: "40" },
    ]);
  });

  it("invalidates previews when two edits net to the same allocation, not when another owner changes", async () => {
    const owner = (email: string) => db.user.create({ data: { email, passwordHash: "synthetic" } });
    const [user, other] = await Promise.all([owner("revision@test.invalid"), owner("other@test.invalid")]);
    const bucket = (userId: string, name: string) => db.bucket.create({ data: { userId, name, currency: "ARS" } });
    const [a, b] = await Promise.all([bucket(user.id, "A"), bucket(user.id, "B")]);
    const periodStart = new Date("2024-11-01T00:00:00Z");
    const period = (bucketId: string, allocated: string) => db.bucketPeriod.create({ data: { bucketId, periodStart, allocated } });
    const [one, two] = await Promise.all([period(a.id, "10"), period(b.id, "15")]);
    const read = () => db.$transaction(tx => readBudgetMonthCloseLedgerRevision(tx, user.id, "2024-12", new Date("2025-01-01T00:00:00Z")));
    const initial = await read();
    await period((await bucket(other.id, "Other owner's bucket")).id, "100");
    expect(await read()).toBe(initial);
    await db.$transaction([
      db.bucketPeriod.update({ where: { id: one.id }, data: { allocated: "12" } }),
      db.bucketPeriod.update({ where: { id: two.id }, data: { allocated: "13" } }),
    ]);
    expect(await read()).not.toBe(initial);
  });

  it("previews returned budget without losing protection, card debt or planned installments", async () => {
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
    const read = (references: Record<string, unknown> = {}) => db.$transaction(tx => readBudgetMonthCloseCandidate(tx, user.id, {
      month: "2024-11", ...references,
      protectedAccountIds: [], protectedBuckets: [{ bucketId: emergency.id }],
    }, new Date("2024-12-08T12:00Z")));
    const candidate = await read();
    expect(candidate.snapshot.currentBudget).toMatchObject({
      currency: "ARS", totalSpendable: "380", toAssignBefore: "330", toAssignAfter: "380",
      carried: { protected: "30", postedCardDebt: "40", plannedInstallments: "50" },
    });
    expect(candidate.snapshot.retainedInstallmentFunding).toEqual([
      { bucketId: bucket.id, currency: "ARS", amount: "50" },
    ]);
    expect(candidate.snapshot.offsets).toEqual([{ bucketId: bucket.id, currency: "ARS", amount: "-50" }]);
    expect(candidate.snapshot.nativeCashOffsets).toEqual(candidate.snapshot.offsets);
    expect(candidate.blockers).toEqual([]);
    expect(candidate.cutoff.toISOString()).toBe("2024-12-01T00:00:00.000Z");
    expect(candidate.snapshot.cashEvidence).toMatchObject({ allCashAnchorsMatch: false,
      accounts: [{ accountId: account.id, opening: "missing", closing: "missing" }],
    });
    const withMismatch = await read({
      accountAnchors: [{ accountId: account.id, currency: "ARS", opening: "0", closing: "499" }],
    });
    expect(withMismatch.blockers).toEqual([]);
    expect(withMismatch.snapshot.cashEvidence?.accounts).toMatchObject([
      { accountId: account.id, opening: "match", closing: "mismatch" },
    ]);
    expect(withMismatch.snapshot.currentBudget).toEqual(candidate.snapshot.currentBudget);
    const charge = await db.movement.create({ data: {
      userId: user.id, type: "credit_expense", accountToId: card.id,
      currencyTo: "ARS", amountTo: "50", occurredAt: new Date("2024-12-03T00:00Z"),
    } });
    const ambiguous = await read();
    expect(ambiguous.blockers).toEqual(["INSTALLMENT_LINK_REVIEW"]);
    const pending = ambiguous.snapshot.installments.pending[0];
    expect(ambiguous.snapshot.installments.possibleOverlaps[0]).toMatchObject({
      id: pending.id, charges: [{ movementId: charge.id }],
    });
    await db.installment.update({ where: { id: pending.id }, data: { movementId: charge.id, status: "confirmed" } });
    const linked = await read();
    expect(linked.blockers).toEqual([]);
    expect(linked.snapshot.installments.posted).toMatchObject([{ movementId: charge.id, amount: "50" }]);
    expect(linked.snapshot.currentBudget.carried).toMatchObject({ postedCardDebt: "90", plannedInstallments: "0" });
    expect(linked.snapshot.retainedInstallmentFunding).toEqual([]);
    expect(linked.snapshot.offsets).toEqual([{ bucketId: bucket.id, currency: "ARS", amount: "-100" }]);
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
  });

  it("persists fixed-funding release scope for a close and keeps newer funding and protected envelopes", async () => {
    const user = await db.user.create({ data: { email: "fixed-release@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const month = "2024-11", createdAt = new Date("2024-10-01T00:00Z");
    const midNovember = new Date("2024-11-20T12:00Z"), earlyDecember = new Date("2024-12-01T00:00Z");
    const asOf = new Date("2024-12-08T12:00Z");
    const cash = await db.account.create({ data: { userId: user.id, name: "Cash", currency: "ARS", type: "bank", createdAt } });
    const [ordinary, savings] = await Promise.all(["Ordinary", "Savings"].map(name =>
      db.bucket.create({ data: { userId: user.id, name, currency: "ARS", createdAt } })));
    await createMovement(db, user.id, { type: "income", accountToId: cash.id, amountTo: "5000", occurredAt: midNovember.toISOString() });
    const seed = (date: Date, allocations: ReturnType<typeof attributeFixedBudgetReleases>) =>
      db.fixedBudgetFunding.create({ data: { userId: user.id, createdAt: date, allocations,
        mutationId: randomUUID(), signature: "a".repeat(64), previewToken: "b".repeat(64), result: {} } });
    await seed(midNovember, [{ bucketId: ordinary.id, amountArs: "500" }, { bucketId: savings.id, amountArs: "800" }]);
    await seed(earlyDecember, [{ bucketId: ordinary.id, amountArs: "100" }]);
    const active = await db.$transaction(tx => readActiveFixedBudgetAllocations(tx, user.id, asOf));
    await seed(new Date("2024-12-03T00:00Z"),
      attributeFixedBudgetReleases([{ bucketId: ordinary.id, amountArs: "-540" }], active));
    const protection = { protectedAccountIds: [], protectedBuckets: [{ bucketId: savings.id }] };
    const input = { month, ...protection };
    const candidate = await db.$transaction(tx => readBudgetMonthCloseCandidate(tx, user.id, input, asOf));
    expect(candidate.blockers).toEqual([]);
    expect(candidate.snapshot.fixedFundingReleaseBucketIds).toEqual([ordinary.id]);
    expect(candidate.snapshot.currentBudget).toMatchObject({
      toAssignBefore: "4140", toAssignAfter: "4140", carried: { protected: "800" },
    });
    const hash = budgetMonthCloseRevision(user.id, month, candidate.choiceKey, candidate);
    await persistBudgetMonthClose(db, user.id, { month, choiceKey: candidate.choiceKey, previewHash: hash },
      (tx) => readBudgetMonthCloseCandidate(tx, user.id, input, asOf));

    const remaining = await db.$transaction(tx => readActiveFixedBudgetAllocations(tx, user.id, asOf));
    expect(remaining).toEqual(expect.arrayContaining([
      { bucketId: savings.id, amountArs: "800", createdAt: midNovember },
      { bucketId: ordinary.id, amountArs: "100", createdAt: earlyDecember },
      { bucketId: ordinary.id, amountArs: "-40", createdAt: earlyDecember },
    ]));
    expect(remaining).toHaveLength(3);
  });


  it("shows the same read-only preview and applies one receipt through web and MCP", async () => {
    const user = await db.user.create({ data: { email: "parity@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const now = new Date();
    const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const checking = await db.account.create({ data: {
      userId: user.id, name: "Synthetic checking", type: "bank", currency: "ARS",
      createdAt: new Date(previous.getTime() - 86400000),
    } });
    const input = { month: previous.toISOString().slice(0, 7), protectedAccountIds: [], protectedBuckets: [] };
    const ctx = await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } });
    const web = await appRouter.createCaller(ctx).overview.previewBudgetMonthCloseCandidate(input);
    const mcp = await handleToolCall(db, user.id, "preview_budget_month_close_candidate", input, ["buckets:read"]);
    expect(mcp).toEqual(web);
    expect(web).toMatchObject({ mode: "read_only", canApply: true,
      blockers: [], previewHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
    const confirmation = { plan: input, previewHash: web.previewHash!, confirm: true as const };
    await expect(handleToolCall(db, user.id, "confirm_budget_month_close", confirmation, ["buckets:read"])).rejects.toThrow(/write/);
    const [webReceipt, mcpReceipt] = await Promise.all([
      appRouter.createCaller(ctx).overview.confirmBudgetMonthClose(confirmation),
      handleToolCall(db, user.id, "confirm_budget_month_close", confirmation, ["buckets:write"]),
    ]);
    expect(webReceipt).toEqual(mcpReceipt);
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.account.count({ where: { id: checking.id } })).toBe(1);
    expect(await db.movement.count({ where: { userId: user.id } })).toBe(0);
  });

  it("requires a complete reviewed funding plan and preserves recorded card coverage", async () => {
    const historical = new Date("2024-11-15T12:00Z");
    const asOf = new Date("2024-12-08T12:00Z");
    const user = await db.user.create({ data: { email: "intent@test.invalid", passwordHash: "synthetic", timezone: "UTC", fxRateUsdArs: "10" } });
    const bank = (currency: "ARS" | "USD") => db.account.create({ data: {
      userId: user.id, name: `Synthetic ${currency}`, type: "bank", currency, createdAt: historical,
    } });
    const ars = await bank("ARS");
    const usd = await bank("USD");
    const { account: card } = await createCreditCard(db, user.id, {
      name: "Synthetic card", currency: "ARS",
    });
    await db.account.update({ where: { id: card.id }, data: { createdAt: historical } });
    const bucket = await db.bucket.create({ data: { userId: user.id, name: "Synthetic shopping", currency: "ARS", createdAt: historical } });
    await db.bucketPeriod.createMany({ data: [
      { bucketId: bucket.id, periodStart: new Date("2024-11-01T00:00:00Z"), sourceCurrency: "USD", allocated: "10", indicativeRate: "10" },
      { bucketId: bucket.id, periodStart: new Date("2024-12-01T00:00:00Z"), sourceCurrency: "ARS", allocated: "100" },
    ] });
    await db.movement.createMany({ data: [
      { userId: user.id, type: "income", accountToId: ars.id, currencyTo: "ARS", amountTo: "1000", occurredAt: historical },
      { userId: user.id, type: "income", accountToId: usd.id, currencyTo: "USD", amountTo: "30", occurredAt: historical },
      { userId: user.id, type: "expense", accountFromId: ars.id, currencyFrom: "ARS", amountFrom: "100",
        bucketId: bucket.id, bucketDelta: "-100", occurredAt: historical },
      { userId: user.id, type: "credit_expense", accountToId: card.id, currencyTo: "ARS", amountTo: "50",
        bucketId: bucket.id, bucketToId: card.paymentBucketId, bucketDelta: "0", bucketCoveredDelta: "0",
        reserveCurrency: "USD", reserveDelta: "-5", occurredAt: new Date("2024-12-03T12:00Z") },
    ] });
    const input = { month: "2024-11", protectedAccountIds: [], protectedBuckets: [] };
    const ctx = await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(asOf);
    try {
      const web = await appRouter.createCaller(ctx).overview.previewBudgetMonthCloseCandidate(input);
      const mcp = await handleToolCall(db, user.id, "preview_budget_month_close_candidate", input, ["buckets:read"]);
      expect(mcp).toEqual(web);
      expect(web).toMatchObject({
        canApply: false, previewHash: null, blockers: ["ENVELOPE_RECALCULATION_REQUIRED"],
        snapshot: {
          offsets: [], nativeCashOffsets: [],
          currentBudget: { totalSpendable: "1150", toAssignAfter: null, carried: { postedCardDebt: "50" } },
          fundingReview: {
            basis: "recorded_card_coverage_unchanged",
            ifNewFunding: { toAssign: "1100", remainingByEnvelope: [{ bucketId: bucket.id, remaining: "50" }] },
            ifPriorDeficitCompensation: { toAssign: "1150", remainingByEnvelope: [{ bucketId: bucket.id, remaining: "-50" }] },
          },
        },
      });
      expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
      expect(await db.movement.count({ where: { userId: user.id } })).toBe(4);
      const resolution = {
        preservePostedCardCoverage: true,
        allocations: [{ bucketId: bucket.id, use: "prior_deficit" as const }],
      };
      const api = appRouter.createCaller(ctx).overview;
      const incomplete = await api.previewBudgetMonthCloseCandidate({ ...input, fundingResolution: { ...resolution, allocations: [] } });
      expect(incomplete).toMatchObject({ canApply: false, previewHash: null });
      const missingCoverage = await api.previewBudgetMonthCloseCandidate({ ...input,
        fundingResolution: { ...resolution, preservePostedCardCoverage: false } });
      expect(missingCoverage).toMatchObject({ canApply: false, previewHash: null });
      const unknown = await api.previewBudgetMonthCloseCandidate({ ...input,
        fundingResolution: { ...resolution, allocations: [{ bucketId: randomUUID(), use: "prior_deficit" }] } });
      expect(unknown.blockers).toContain("STALE_FUNDING_CHOICES");

      const plan = { ...input, fundingResolution: resolution };
      const resolved = await api.previewBudgetMonthCloseCandidate(plan);
      expect(await handleToolCall(db, user.id, "preview_budget_month_close_candidate", plan, ["buckets:read"])).toEqual(resolved);
      expect(resolved).toMatchObject({
        canApply: true,
        blockers: [],
        snapshot: {
          currentBudget: { totalSpendable: "1150", toAssignAfter: "1150", carried: { postedCardDebt: "50" } },
          fundingResolution: {
            releasedFunding: [{ bucketId: bucket.id, currency: "ARS", amount: "100" }],
            remainingByEnvelope: [{ bucketId: bucket.id, remaining: "-50" }],
          },
        },
      });
      const before = await getOverview(db, user.id);
      const confirmation = { plan, previewHash: resolved.previewHash!, confirm: true as const };
      await expect(api.confirmBudgetMonthClose({ ...confirmation, plan: { ...plan, fundingResolution: {
        ...resolution, allocations: [{ bucketId: bucket.id, use: "new_funding" }],
      } } })).rejects.toThrow(/vista previa/);
      const receipt = await api.confirmBudgetMonthClose(confirmation);
      expect(await handleToolCall(db, user.id, "confirm_budget_month_close", confirmation, ["buckets:write"])).toEqual(receipt);
      const after = await getOverview(db, user.id);
      expect(after.accounts).toEqual(before.accounts);
      expect(after.buckets.find(row => row.isPaymentBucket)).toEqual(before.buckets.find(row => row.isPaymentBucket));
      expect(after.buckets.find(row => row.id === bucket.id)).toMatchObject({ firm: "0", reserves: { USD: "-5" } });
      expect(await db.movement.count({ where: { userId: user.id } })).toBe(4);
      expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(1);

    } finally {
      vi.useRealTimers();
    }
  });

  it("will not apply the historical offsets when the opening month was reset separately", async () => {
    const user = await db.user.create({ data: { email: "already-reset@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const input = { month, accountAnchors: [], protectedAccountIds: [], protectedBuckets: [] };
    const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } }));
    const quoted = await api.overview.previewBudgetMonthCloseCandidate(input);
    expect(quoted.canApply).toBe(true);
    await db.budgetReset.create({ data: {
      userId: user.id, month: now.toISOString().slice(0, 7), cutoff: now, currency: "ARS", formatVersion: 1,
      previewHash: "0".repeat(64), snapshot: { offsets: [], nativeCashOffsets: [] },
    } });
    const next = await api.overview.previewBudgetMonthCloseCandidate(input);
    expect(next).toMatchObject({ canApply: false, previewHash: null, blockers: ["NEXT_MONTH_ALREADY_RESET"] });
    await expect(api.overview.confirmBudgetMonthClose({ plan: input, previewHash: quoted.previewHash!, confirm: true }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
  });

  it("rejects a stale confirmation when a concurrent earlier movement wins the owner lock", async () => {
    const user = await db.user.create({ data: { email: "concurrency@test.invalid", passwordHash: "synthetic", timezone: "UTC" } });
    const account = await db.account.create({ data: { userId: user.id, name: "Bank", type: "bank", currency: "ARS" } });
    const month = "2024-11";
    const cutoff = new Date("2024-12-01T00:00Z");
    const choiceKey = "synthetic-lock-race";
    const evaluate = async (tx: Parameters<typeof readBudgetMonthCloseLedgerRevision>[0], userId: string) => ({
      currency: "ARS" as const, cutoff, blockers: [], snapshot: { offsets: [] },
      stateFingerprint: await readBudgetMonthCloseLedgerRevision(tx, userId, "2024-12", new Date("2025-01-01T00:00Z")),
    });
    const initial = await db.$transaction(tx => evaluate(tx, user.id));
    const input = { month, choiceKey, previewHash: budgetMonthCloseRevision(user.id, month, choiceKey, initial) };
    let markWritten!: () => void;
    let release!: () => void;
    const written = new Promise<void>(resolve => { markWritten = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    const writer = db.$transaction(async tx => {
      await tx.movement.create({ data: {
        userId: user.id, type: "income", accountToId: account.id, amountTo: "1", currencyTo: "ARS",
        occurredAt: new Date("2024-11-29T23:55:00Z"),
      } });
      markWritten();
      await released;
    });
    await Promise.race([written, writer]);
    try {
      const closing = persistBudgetMonthClose(db, user.id, input, evaluate);
      release();
      await expect(closing).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      release();
      await writer;
    }
  });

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
    const income = await createMovement(db, user.id, {
      type: "income", accountToId: account.id, amountTo: "300", occurredAt: "2024-11-05T12:00:00.000Z",
    });
    await createMovement(db, user.id, {
      type: "expense", accountFromId: account.id, bucketId: bucket.id, amountFrom: "20", occurredAt: cutoff.toISOString(),
    });
    const protect = { protectedBuckets: [{ bucketId: emergency.id }], protectedAccountIds: [] };
    const before = await getOverview(db, user.id);
    expect(summarizeSpendableBudget(before, [], protect)).toMatchObject({ totalSpendableArs: "250", toAssignArs: "170" });
    expect((await bucketDetailForUser(db, user.id, bucket.id)).history[0]).toMatchObject({
      month: "2024-12-01", available: "80", spent: "20",
    });

    const candidate = {
      currency: "ARS" as const, cutoff, blockers: [], stateFingerprint: "synthetic-only",
      snapshot: {
        offsets: [{ bucketId: bucket.id, currency: "ARS", amount: "-100" }],
        nativeCashOffsets: [{ bucketId: bucket.id, currency: "ARS", amount: "-100" }],
      },
    };
    const choiceKey = "synthetic";
    const input = { month, choiceKey, previewHash: budgetMonthCloseRevision(user.id, month, choiceKey, candidate) };
    const apply = () => persistBudgetMonthClose(db, user.id, input, async () => candidate);
    const [first, replay] = await Promise.all([apply(), apply()]);
    expect(first).toEqual(replay);
    expect(await db.budgetMonthClose.count({ where: { userId: user.id } })).toBe(1);
    const after = await getOverview(db, user.id);
    expect(after.accounts).toEqual(before.accounts);
    expect(after.toAssign).toEqual([{ currency: "ARS", amount: "270" }]);
    expect(after.reconciliation[0]).toMatchObject({ unexplainedDifference: "0", isReconciled: true });
    expect(await db.movement.count({ where: { userId: user.id } })).toBe(2);
    expect(after.buckets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: emergency.id, available: "30" }),
      expect.objectContaining({ id: bucket.id, available: "-20" }),
    ]));
    expect((await bucketSlicesFor(db, bucket.id, user.id)).firm.toFixed()).toBe("-20");
    const webDetail = await bucketDetailForUser(db, user.id, bucket.id);
    expect(webDetail.available).toBe("-20");
    expect(webDetail.history).toMatchObject([
      { month: "2024-12-01", available: "-20", spent: "20", openingAdjustment: "-100" },
      { month: "2024-11-01", available: "100", spent: "0" },
    ]);
    const reOpened = await db.$transaction(tx => readBudgetMonthCloseCandidate(tx, user.id, {
      month, accountAnchors: [], protectedAccountIds: [], protectedBuckets: [],
    }, new Date("2024-12-08T12:00Z")));
    expect(reOpened.blockers).toContain("ALREADY_CLOSED");
    expect(reOpened.snapshot.offsets).toEqual([]);
    expect(reOpened.snapshot.currentBudget.toAssignBefore).toBe(reOpened.snapshot.currentBudget.toAssignAfter);
    expect(await handleToolCall(db, user.id, "get_bucket_detail", { id: bucket.id }, ["buckets:read"])).toEqual(webDetail);
    expect(summarizeSpendableBudget(after, [], protect)).toMatchObject({
      totalSpendableArs: "250", toAssignArs: "250",
    });
    // Once closed, every historical writer hits the same DB constraint, even
    // when it bypasses createMovement. Labels and new-month writes still work.
    await db.movement.update({ where: { id: income.id }, data: { description: "Updated label" } });
    for (const operation of [
      () => db.movement.update({ where: { id: income.id }, data: { amountTo: "301" } }),
      () => db.movement.delete({ where: { id: income.id } }),
      () => db.movement.create({ data: { userId: user.id, type: "income", accountToId: account.id, amountTo: "1",
        currencyTo: "ARS", occurredAt: new Date("2024-11-29T00:00Z") } }),
      () => db.bucketPeriod.updateMany({ where: { bucketId: bucket.id, periodStart }, data: { allocated: "90" } }),
      // No movement FK protects this funded bucket; cascading must fail anyway.
      () => db.bucket.delete({ where: { id: emergency.id } }),
    ]) {
      await expect(operation()).rejects.toThrow(/período ya cerrado|budget_month_close_history_guard/);
    }
    expect((await getOverview(db, user.id)).accounts).toEqual(before.accounts);
    await createMovement(db, user.id, {
      type: "income", accountToId: account.id, amountTo: "1", occurredAt: cutoff.toISOString(),
    });
    expect((await getOverview(db, user.id)).accounts[0].balance).toBe("281");

  });
});
