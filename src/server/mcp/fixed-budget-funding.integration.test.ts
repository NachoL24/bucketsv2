import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { createCreditCard } from "@/server/services/credit-cards";
import { accountBalanceFor } from "@/server/services/bucket-queries";
import { resetDb } from "@/test/reset-db";
import { fundDashboardBucket, releaseDashboardBucket } from "./spendable-budget";
import { getDashboardBucketDetail, getDashboardOverview } from "@/server/services/dashboard-overview";
import { handleToolCall } from "./tools";

let userId: string, walletId: string, bankId: string, cardId: string, paymentBucketId: string;
let travelId: string, emergencyId: string;
const scopes = ["buckets:read", "buckets:write"];
const call = (name: string, args: Record<string, unknown>) => handleToolCall(db, userId, name, args, scopes);
const protection = () => ({ protectedAccountIds: [], protectedBuckets: [{ bucketId: emergencyId }] });
const budget = () => call("get_spendable_budget", protection());
const preview = (amountArs: string) => call("preview_fixed_budget_funding", {
  ...protection(), allocations: [{ bucketId: travelId, amountArs }],
});
const movements = () => db.movement.count({ where: { userId } });
const ledger = async () => ({
  movements: await movements(),
  funding: await db.bucketPeriod.findMany({ where: { bucket: { userId } }, orderBy: { id: "asc" } }),
  wallet: (await accountBalanceFor(db, walletId, userId)).toString(),
  bank: (await accountBalanceFor(db, bankId, userId)).toString(),
  card: (await accountBalanceFor(db, cardId, userId)).toString(),
});

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "fixed-funding@example.test", passwordHash: "x", fxRateUsdArs: "1745" } })).id;
  walletId = (await db.account.create({ data: { userId, name: "USD wallet", type: "wallet", currency: "USD" } })).id;
  bankId = (await db.account.create({ data: { userId, name: "ARS bank", type: "bank", currency: "ARS" } })).id;
  const card = await createCreditCard(db, userId, { name: "Test Visa", currency: "ARS" });
  cardId = card.account.id;
  paymentBucketId = card.paymentBucket.id;
  travelId = (await db.bucket.create({ data: { userId, name: "Trip", currency: "ARS" } })).id;
  emergencyId = (await db.bucket.create({ data: { userId, name: "Emergency", currency: "USD" } })).id;
  await call("create_movement", { type: "income", accountToId: walletId, amountTo: "2000" });
  await call("fund_bucket", { bucketId: emergencyId, amount: "1000" });
});

describe("fixed-budget funding through MCP, temporary PostgreSQL", () => {
  it("keeps a preview fixed after FX changes and never writes funding, movements or balances", async () => {
    const before = await ledger();
    expect(await preview("250000")).toMatchObject({
      canApply: true, toAssignBeforeArs: "1745000", toAssignAfterArs: "1495000",
      buckets: [{ plannedAfterArs: "250000" }],
    });
    await call("set_fx_rate", { rate: "1700" });
    expect(await preview("250000")).toMatchObject({
      canApply: true, toAssignBeforeArs: "1700000", toAssignAfterArs: "1450000",
      buckets: [{ plannedAfterArs: "250000" }],
    });
    expect(await preview("1800000")).toMatchObject({
      canApply: false, toAssignAfterArs: "0", missingCoverageArs: "100000",
      buckets: [{ plannedAfterArs: "1800000", spendableAfterArs: null }],
    });
    expect(await ledger()).toEqual(before);
    expect(await budget()).toMatchObject({
      toAssignArs: "1700000", deductions: { protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
  });

  it("confirms once, spends only once, and never creates peso cash or a native card reserve", async () => {
    const before = await ledger();
    const proposal = await preview("250000");
    const request = { ...protection(), allocations: [{ bucketId: travelId, amountArs: "250000" }],
      confirm: true, previewToken: proposal.previewToken, clientMutationId: randomUUID() };
    const [applied, replay] = await Promise.all([call("confirm_fixed_budget_funding", request), call("confirm_fixed_budget_funding", request)]);
    expect(replay).toEqual(applied);
    await expect(call("confirm_fixed_budget_funding", { ...request, allocations: [{ bucketId: travelId, amountArs: "250001" }] })).rejects.toThrow("otro fondeo");
    await expect(call("confirm_fixed_budget_funding", { ...request, clientMutationId: randomUUID() })).rejects.toThrow("presupuesto cambió");
    expect(await ledger()).toEqual(before);
    expect(await db.fixedBudgetFunding.count({ where: { userId } })).toBe(1);
    expect(await budget()).toMatchObject({ toAssignArs: "1495000", buckets: [{ id: travelId, spendableArs: "250000" }] });

    await call("set_fx_rate", { rate: "1700" });
    expect(await budget()).toMatchObject({ toAssignArs: "1450000", buckets: [{ id: travelId, spendableArs: "250000" }] });
    await call("create_movement", { type: "credit_expense", accountToId: cardId, bucketId: travelId, amountTo: "250000" });
    expect(await budget()).toMatchObject({
      toAssignArs: "1450000", deductions: { postedCardDebtArs: "250000", protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
    expect(await call("get_bucket_detail", { id: paymentBucketId })).toMatchObject({ firm: "0" });
    const payment = { accountFromId: bankId, accountToId: cardId, amount: "250000",
      occurredAt: new Date().toISOString(), useFreeFunds: true };
    const paymentBefore = await call("preview_card_payment", payment);
    expect(paymentBefore).toMatchObject({ insufficientAccount: true, before: { account: "0", firm: "0" } });
    await call("create_movement", { type: "exchange", accountFromId: walletId, accountToId: bankId,
      amountFrom: "150", amountTo: "255000", rate: "1700" });
    const ready = await call("preview_card_payment", payment);
    expect(ready).toMatchObject({ insufficientAccount: false, cover: "250000", before: { account: "255000", firm: "0" } });
    await call("register_card_payment", { ...payment, previewToken: ready.previewToken, clientMutationId: randomUUID() });
    expect(await ledger()).toMatchObject({ wallet: "1850", bank: "5000", card: "0" });
    expect(await budget()).toMatchObject({
      toAssignArs: "1450000", deductions: { postedCardDebtArs: "0", protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
  });

  it("assigns a fixed peso budget via the dashboard, with confirmed protection and identical web/detail projections", async () => {
    const before = await ledger();
    const request = { bucketId: travelId, amountArs: "250000", clientMutationId: randomUUID() };
    await expect(fundDashboardBucket(db, userId, request)).rejects.toThrow("protecciones confirmadas");
    await db.budgetMonthClose.create({ data: {
      userId, month: "2020-01", cutoff: new Date("2020-02-01T03:00:00Z"), currency: "ARS",
      formatVersion: 1, previewHash: "a".repeat(64), snapshot: { offsets: [], ...protection() },
    } });
    await expect(fundDashboardBucket(db, userId, { ...request, bucketId: emergencyId })).rejects.toThrow("sobre de gastos");
    await expect(fundDashboardBucket(db, userId, { ...request, amountArs: "2000000" })).rejects.toThrow("presupuesto no alcanza");
    await expect(fundDashboardBucket(db, userId, request)).resolves.toEqual({ success: true });
    await expect(fundDashboardBucket(db, userId, request)).resolves.toEqual({ success: true });
    expect(await db.fixedBudgetFunding.count({ where: { userId } })).toBe(1);
    expect(await ledger()).toEqual(before);
    const dashboard = await getDashboardOverview(db, userId);
    expect(dashboard.assignment).toMatchObject({ status: "estimated", toAssignArs: "1495000",
      budgetBuckets: [{ id: travelId, estimatedBudgetArs: "250000", spendableArs: "250000" }] });
    expect(await getDashboardBucketDetail(db, userId, travelId)).toMatchObject({
      available: "0", budgetAssignment: dashboard.assignment,
    });
    const release = { bucketId: travelId, amountArs: "50000", clientMutationId: randomUUID() };
    await expect(releaseDashboardBucket(db, userId, { ...release, amountArs: "250001" })).rejects.toThrow("más del presupuesto");
    await expect(releaseDashboardBucket(db, userId, { ...release, toBucketId: emergencyId })).rejects.toThrow("sobre de gastos");
    await expect(releaseDashboardBucket(db, userId, release)).resolves.toEqual({ success: true });
    await expect(releaseDashboardBucket(db, userId, release)).resolves.toEqual({ success: true });
    expect(await budget()).toMatchObject({ toAssignArs: "1545000", buckets: [{ id: travelId, spendableArs: "200000" }] });
    const other = await db.bucket.create({ data: { userId, name: "Other", currency: "USD" } });
    await expect(releaseDashboardBucket(db, userId, { ...release, toBucketId: other.id, clientMutationId: randomUUID() })).resolves.toEqual({ success: true });
    expect(await budget()).toMatchObject({ toAssignArs: "1545000", buckets: expect.arrayContaining([
      { id: travelId, spendableArs: "150000" }, { id: other.id, spendableArs: "50000" },
    ].map(row => expect.objectContaining(row))) });
    expect(await db.fixedBudgetFunding.count({ where: { userId } })).toBe(3);
    expect(await ledger()).toEqual(before);
  });

  it("rejects an old preview after recotization and a fresh preview that does not fit", async () => {
    const request = { ...protection(), allocations: [{ bucketId: travelId, amountArs: "1720000" }],
      confirm: true, previewToken: (await preview("1720000")).previewToken, clientMutationId: randomUUID() };
    await call("set_fx_rate", { rate: "1700" });
    const before = await ledger();
    await expect(call("confirm_fixed_budget_funding", request)).rejects.toThrow("presupuesto cambió");
    await expect(call("confirm_fixed_budget_funding", { ...request, previewToken: (await preview("1720000")).previewToken }))
      .rejects.toThrow("presupuesto no alcanza");
    expect(await ledger()).toEqual(before);
    expect(await db.fixedBudgetFunding.count({ where: { userId } })).toBe(0);
  });

  it("releases fixed ordinary assignments on a real budget reset without creating native offsets", async () => {
    const before = await ledger();
    const proposal = await preview("250000");
    await call("confirm_fixed_budget_funding", { ...protection(), allocations: [{ bucketId: travelId, amountArs: "250000" }],
      confirm: true, previewToken: proposal.previewToken, clientMutationId: randomUUID() });
    const restart = await call("preview_budget_reset_now", protection());
    expect(restart).toMatchObject({
      status: "READY_FOR_REVIEW", fixedFundingReleased: true, offsets: [],
      before: { close: { toAssignBefore: "1495000" } },
      after: { close: { toAssignBefore: "1745000" } },
    });
    await call("confirm_budget_reset_now", {
      protection: protection(), quotedAt: restart.quotedAt, revision: restart.revision, confirm: true,
    });
    expect(await budget()).toMatchObject({
      toAssignArs: "1745000", buckets: [{ id: travelId, spendableArs: "0" }],
    });
    expect(await ledger()).toEqual(before);
    expect(await db.fixedBudgetFunding.count({ where: { userId } })).toBe(1);
  });

  it("remembers which envelopes were released at a reset even if protection changes later", async () => {
    const otherId = (await db.bucket.create({ data: { userId, name: "Ordinary", currency: "ARS" } })).id;
    const allocations = [{ bucketId: travelId, amountArs: "250000" }, { bucketId: otherId, amountArs: "100000" }];
    const proposal = await call("preview_fixed_budget_funding", { ...protection(), allocations });
    await call("confirm_fixed_budget_funding", { ...protection(), allocations, confirm: true,
      previewToken: proposal.previewToken, clientMutationId: randomUUID() });

    const protectedTrip = { protectedAccountIds: [], protectedBuckets: [{ bucketId: emergencyId }, { bucketId: travelId }] };
    const reset = await call("preview_budget_reset_now", protectedTrip);
    expect(reset).toMatchObject({
      status: "READY_FOR_REVIEW", fixedFundingReleaseBucketIds: [otherId],
      before: { close: { toAssignBefore: "1395000" } }, after: { close: { toAssignBefore: "1495000" } },
    });
    await call("confirm_budget_reset_now", {
      protection: protectedTrip, quotedAt: reset.quotedAt, revision: reset.revision, confirm: true,
    });
    expect(await call("get_spendable_budget", protectedTrip)).toMatchObject({
      toAssignArs: "1495000", deductions: { protectedArs: "1995000" },
      buckets: [{ id: otherId, spendableArs: "0" }],
    });

    const protectReleasedInstead = { protectedAccountIds: [], protectedBuckets: [{ bucketId: emergencyId }, { bucketId: otherId }] };
    expect(await call("get_spendable_budget", protectReleasedInstead)).toMatchObject({
      toAssignArs: "1495000", deductions: { protectedArs: "1745000" },
      buckets: [{ id: travelId, spendableArs: "250000" }],
    });
    // Even a subsequent receipt that does not release this envelope must not
    // revive money released in the earlier reset.
    const now = new Date();
    const later = now;
    const month = "2020-01";
    await db.budgetMonthClose.create({ data: {
      userId, month, cutoff: later, currency: "ARS", formatVersion: 1, previewHash: "f".repeat(64),
      snapshot: { offsets: [], fixedFundingReleaseBucketIds: [] },
    } });
    expect(await call("get_spendable_budget", protectReleasedInstead)).toMatchObject({
      toAssignArs: "1495000", deductions: { protectedArs: "1745000" },
      buckets: [{ id: travelId, spendableArs: "250000" }],
    });
  });


  it("exposes why the legacy ARS fund write cannot stand in for fixed-budget funding", async () => {
    await call("set_fx_rate", { rate: "1700" });
    // Legacy control, NOT an implementation of the new preview. A firm ARS
    // reserve can appear when the only operating cash is still in USD.
    await call("fund_bucket", { bucketId: travelId, amount: "250000", sourceCurrency: "ARS" });
    const funded = await budget();
    expect(funded.toAssignArs).toBe("1450000");
    await call("create_movement", { type: "credit_expense", accountToId: cardId, bucketId: travelId, amountTo: "250000" });
    expect(await budget()).toMatchObject({
      toAssignArs: funded.toAssignArs, deductions: { postedCardDebtArs: "250000", protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
    const reserve = await call("get_bucket_detail", { id: paymentBucketId });
    expect(reserve.firm).toBe("250000");
    const payment = { accountFromId: bankId, accountToId: cardId, amount: "250000", occurredAt: new Date().toISOString() };
    expect(await call("preview_card_payment", payment)).toMatchObject({ insufficientAccount: true, before: { account: "0", debt: "250000" } });

    // Once the actual exchange has been recorded, the existing payment path
    // uses real pesos; cash and debt fall together, without a second deduction.
    await call("create_movement", { type: "exchange", accountFromId: walletId, accountToId: bankId,
      amountFrom: "150", amountTo: "255000", rate: "1700" });
    const ready = await call("preview_card_payment", payment);
    expect(ready).toMatchObject({ insufficientAccount: false, before: { account: "255000" } });
    expect((await budget()).toAssignArs).toBe(funded.toAssignArs);
    const request = { ...payment, previewToken: ready.previewToken, clientMutationId: randomUUID() };
    const registered = await call("register_card_payment", request);
    expect((await call("register_card_payment", request)).movementId).toBe(registered.movementId);
    expect(await budget()).toMatchObject({
      toAssignArs: funded.toAssignArs, deductions: { postedCardDebtArs: "0", protectedArs: "1700000" },
    });
    expect(await ledger()).toMatchObject({ wallet: "1850", bank: "5000", card: "0" });
  });
});
