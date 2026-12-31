import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { budgetCloseCutoffInput, cutoffCalendar, readBudgetCloseCutoff } from "./budget-close-cutoff";
import { readBudgetInputs } from "../mcp/spendable-budget";
import { budgetMonthCloseRevision, persistBudgetMonthClose } from "./budget-month-close-confirmation";
import { decodeBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { getOverview } from "./overview";
import { readBudgetMonthCloseInstallments } from "./budget-month-close-installments";
import { previewBudgetClose } from "./budget-close-preview";
import { applyFixedBudgetAllocations, nativeBudgetReleasedArs, planFixedBudgetRelease, readActiveFixedBudgetAllocations } from "./fixed-budget-funding";
import { computeBudgetHolds } from "./budget-holds";
import { retainCloseInstallmentFunding } from "./budget-month-close-installment-reserves";
import { budgetCloseMonth, budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { historicalAccountAnchorInput } from "./historical-account-anchors";
import { LEG_SELECT } from "./balances";
import { planBudgetMonthCloseOffsets, planNativeCashCloseOffsets, planCloseFundingScenario, resolveCloseFunding } from "./budget-month-close-offsets";

export const budgetMonthCloseInput = budgetCloseProtectionInput.extend({
  month: budgetCloseMonth,
  accountAnchors: z.array(historicalAccountAnchorInput).max(500).default([]),
  fundingResolution: z.object({
    preservePostedCardCoverage: z.boolean(),
    allocations: z.array(z.object({
      bucketId: z.string().uuid(),
      use: z.enum(["new_funding", "prior_deficit"]),
    }).strict()).max(500),
  }).strict().optional(),
}).strict();

export const confirmBudgetMonthCloseInput = z.object({
  plan: budgetMonthCloseInput,
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirm: z.literal(true),
}).strict();

export function normalizeBudgetMonthCloseInput(args: unknown) {
  const input = budgetMonthCloseInput.parse(args);
  const sorted = {
    month: input.month,
    ...(input.fundingResolution ? { fundingResolution: {
      preservePostedCardCoverage: input.fundingResolution.preservePostedCardCoverage,
      allocations: [...input.fundingResolution.allocations].sort((a, b) => a.bucketId.localeCompare(b.bucketId)),
    } } : {}),
    accountAnchors: input.accountAnchors.map(({ accountId, currency, opening, closing }) => (
      { accountId, currency, opening, closing }
    )).sort((a, b) => a.accountId.localeCompare(b.accountId)),
    protectedAccountIds: [...input.protectedAccountIds].sort(),
    protectedBuckets: input.protectedBuckets.map(({ bucketId, backingAccountId }) => (
      { bucketId, backingAccountId }
    )).sort((a, b) => a.bucketId.localeCompare(b.bucketId)),
  };
  const duplicated = (values: string[]) => new Set(values).size !== values.length;
  if (duplicated(sorted.accountAnchors.map(({ accountId }) => accountId)) ||
    duplicated(sorted.fundingResolution?.allocations.map(({ bucketId }) => bucketId) ?? []) ||
    duplicated(sorted.protectedAccountIds) || duplicated(sorted.protectedBuckets.map(({ bucketId }) => bucketId)) ||
    sorted.protectedBuckets.some(({ backingAccountId }) => backingAccountId && !sorted.protectedAccountIds.includes(backingAccountId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "No repitas cuentas ni sobres y verificá el respaldo protegido." });
  }
  return sorted;
}

// Bind material ledger rows, not just aggregates. A replacement, an edit
// with no net effect, or a payment relink must invalidate an old preview.
export async function readBudgetMonthCloseLedgerRevision(
  tx: Prisma.TransactionClient, userId: string, nextMonth: string, horizon: Date,
) {
  const orderBy = { id: "asc" } as const;
  const [accounts, buckets, movements, allocations, statements, recoveries, installments, contacts, offsets, previousCloses, previousResets] =
    await Promise.all([
      tx.account.findMany({ where: { userId }, orderBy,
        select: { id: true, type: true, currency: true, paymentBucketId: true, updatedAt: true } }),
      tx.bucket.findMany({ where: { userId }, orderBy,
        select: { id: true, currency: true, archivedAt: true, updatedAt: true } }),
      tx.movement.findMany({ where: { userId, occurredAt: { lt: horizon } }, orderBy,
        select: { ...LEG_SELECT, id: true, occurredAt: true, currencyFrom: true, updatedAt: true,
          originalPurchaseId: true, parentMovementId: true, aRecuperar: true } }),
      tx.bucketPeriod.findMany({ where: { bucket: { userId }, periodStart: { lte: new Date(`${nextMonth}-01T00:00:00Z`) } },
        orderBy, select: { id: true, bucketId: true, periodStart: true, sourceCurrency: true, indicativeRate: true, allocated: true } }),
      tx.cardStatement.findMany({ where: { account: { userId, type: "credit_card" } }, orderBy,
        select: { id: true, accountId: true, closedOn: true, dueOn: true,
          entries: { orderBy: { movementId: "asc" }, select: { movementId: true, kind: true, amountApplied: true } } } }),
      tx.recovery.findMany({ where: { userId }, orderBy,
        select: { id: true, movementId: true, amount: true, currency: true, status: true,
          settlementMovementId: true, settlementKind: true, confirmedAmount: true, confirmedAgainstAmount: true,
          confirmedReceivedBy: true } }),
      tx.installment.findMany({ where: { userId }, orderBy,
        select: { id: true, seriesId: true, amount: true, dueDate: true, status: true, movementId: true, reservedAmount: true,
          series: { select: { cardId: true, bucketId: true, currency: true, sourceMovementId: true, reservationCurrency: true } } } }),
      tx.contactLedgerEntry.findMany({ where: { userId }, orderBy,
        select: { id: true, contactId: true, currency: true, amount: true, sourceMovementId: true, kind: true, reversesEntryId: true } }),
      tx.contactBudgetOffset.findMany({ where: { userId }, orderBy,
        select: { id: true, contactId: true, currency: true, amount: true, payableMovementIds: true, cancelledAt: true } }),
      tx.budgetMonthClose.findMany({ where: { userId }, orderBy: { month: "asc" },
        select: { month: true, previewHash: true } }),
      tx.budgetReset.findMany({ where: { userId }, orderBy: { month: "asc" }, select: { month: true, previewHash: true } }),
    ]);
  return createHash("sha256").update(JSON.stringify([
    accounts, buckets, movements, allocations, statements, recoveries, installments, contacts, offsets, previousCloses, previousResets,
  ])).digest("hex");
}

// Produce one candidate for both quote and confirmation on the authenticated ledger.
export async function readBudgetMonthCloseCandidate(
  tx: Prisma.TransactionClient, userId: string, args: unknown, asOf: Date,
) {
  const input = normalizeBudgetMonthCloseInput(args);
  const data = await readBudgetCloseCutoff(tx, userId, budgetCloseCutoffInput.parse({
    month: input.month,
    reconstruct: true,
    accountAnchors: input.accountAnchors.length ? input.accountAnchors : undefined,
    openingPlan: { protectedBucketIds: input.protectedBuckets.map(({ bucketId }) => bucketId) },
  }), asOf);
  const { envelopeOpening: opening, reconstruction } = data;
  if (!reconstruction || !opening) throw new Error("Missing close reconstruction.");
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId }, select: { defaultCurrency: true, fxRateUsdArs: true },
  });
  const currentMonth = cutoffCalendar(data.timeZone).monthOf(asOf);
  const ledgerThrough = { instant: asOf, periodStart: new Date(`${currentMonth}-01T00:00:00.000Z`) };
  const { overview, planned, confirmedCards, contactOffsets } = await readBudgetInputs(tx, userId, [], true, asOf, undefined, ledgerThrough);
  const nativeAccounts = new Set(overview.accounts.filter(({ type }) => type !== "credit_card").map(({ id }) => id));
  const ordinaryBuckets = new Set(overview.buckets.filter(({ isPaymentBucket }) => !isPaymentBucket).map(({ id }) => id));
  if (input.protectedAccountIds.some(id => !nativeAccounts.has(id)) ||
    input.protectedBuckets.some(({ bucketId }) => !ordinaryBuckets.has(bucketId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Una cuenta o sobre protegido no pertenece a este presupuesto." });
  }

  const effectiveCutoff = new Date(data.cutoffExclusive);
  const previousClose = await tx.budgetMonthClose.findUnique({
    where: { userId_month: { userId, month: input.month } }, select: { confirmedAt: true },
  });
  const nextMonthReset = await tx.budgetReset.findUnique({
    where: { userId_month: { userId, month: data.nextMonth } }, select: { confirmedAt: true },
  });
  const resolutions = input.fundingResolution && !previousClose && !nextMonthReset
    ? resolveCloseFunding(opening, reconstruction.envelopes, input.fundingResolution.allocations,
      input.fundingResolution.preservePostedCardCoverage)
    : undefined;
  const basePlan = previousClose || nextMonthReset ? { offsets: [], blockers: [] }
    : resolutions ?? planBudgetMonthCloseOffsets(opening);
  const baseCashOffsets = resolutions?.nativeCashOffsets ?? planNativeCashCloseOffsets(basePlan.offsets, reconstruction.envelopes);
  const { ordinary, plannedByCategory, rate } = computeBudgetHolds(overview, planned, input,
    user.defaultCurrency, confirmedCards, undefined, contactOffsets);
  const retain = (offsets: typeof basePlan.offsets, nativeOffsets: typeof baseCashOffsets,
    releasedFunding: NonNullable<typeof resolutions>["releasedFunding"] = []) =>
    retainCloseInstallmentFunding(ordinary, plannedByCategory, offsets, nativeOffsets, releasedFunding,
      user.defaultCurrency, rate);
  const kept = retain(basePlan.offsets, baseCashOffsets, resolutions?.releasedFunding);
  const plan = { ...basePlan, offsets: kept?.offsets ?? basePlan.offsets };
  const nativeCashOffsets = kept?.nativeCashOffsets ?? baseCashOffsets;
  const blockers: string[] = [];
  if (previousClose) blockers.push("ALREADY_CLOSED");
  if (nextMonthReset) blockers.push("NEXT_MONTH_ALREADY_RESET");
  try {
    const format = { formatVersion: 1, snapshot: { offsets: plan.offsets, nativeCashOffsets } };
    decodeBudgetMonthCloseOffsets(format);
    decodeBudgetMonthCloseOffsets(format, "nativeCashOffsets");
  } catch (error) {
    if (!(error instanceof TRPCError) || error.code !== "PRECONDITION_FAILED") throw error;
    blockers.push("UNSUPPORTED_ADJUSTMENT_SIZE");
  }
  // Cash extract comparisons are optional diagnostics, not inputs to the budget or card cycles.
  if (currentMonth !== data.nextMonth) blockers.push("NEXT_MONTH_IS_NOT_CURRENT");
  if (plan.blockers.length) blockers.push("ENVELOPE_RECALCULATION_REQUIRED");
  if (resolutions === null) blockers.push("STALE_FUNDING_CHOICES");
  const projected = plan.offsets.length && !blockers.includes("UNSUPPORTED_ADJUSTMENT_SIZE")
    ? await getOverview(tx, userId, { asOf, ledgerThrough, proposedOffsets: plan.offsets,
      proposedNativeCashOffsets: nativeCashOffsets })
    : overview;
  const projection = (state: typeof overview) => previewBudgetClose(state, planned, input,
    { currency: user.defaultCurrency, timeZone: data.timeZone }, asOf, confirmedCards, contactOffsets);
  const activeFixedFunding = await readActiveFixedBudgetAllocations(tx, userId, asOf);
  const protectedIds = new Set(input.protectedBuckets.map(({ bucketId }) => bucketId));
  const fixedFunding = planFixedBudgetRelease(overview, activeFixedFunding, effectiveCutoff, protectedIds, false, nativeBudgetReleasedArs(plan.offsets, rate));
  const before = projection(applyFixedBudgetAllocations(overview, activeFixedFunding));
  const after = projection(applyFixedBudgetAllocations(projected, fixedFunding.retained));
  if (!kept || before.valuationIncomplete || after.valuationIncomplete) blockers.push("MISSING_BUDGET_REFERENCE");
  if (JSON.stringify(before.carried) !== JSON.stringify(after.carried) ||
    before.close.totalSpendableBefore !== after.close.totalSpendableBefore) blockers.push("CARRY_CHANGED");
  if ([...plan.offsets, ...nativeCashOffsets].some(offset => !ordinaryBuckets.has(offset.bucketId))) blockers.push("ARCHIVED_ENVELOPE_REVIEW");
  const installments = await readBudgetMonthCloseInstallments(tx, userId, new Date(data.startInclusive), asOf, data.nextMonth);
  if (installments.possibleOverlaps.length) blockers.push("INSTALLMENT_LINK_REVIEW");
  const requiresOpeningReview = plan.blockers.length > 0 && blockers.length === 1;
  const matchesRecordedObligations = (proposal: typeof before) =>
    !proposal.valuationIncomplete &&
    before.close.totalSpendableBefore === proposal.close.totalSpendableBefore &&
    JSON.stringify(before.carried) === JSON.stringify(proposal.carried);
  // Neither scenario invents allocation timing or changes recorded card legs.
  // Keep them separate from the confirmation path and hide an unsafe estimate.
  const estimate = async (useMaxPriorCompensation: boolean) => {
    const priorDeficitIds = new Set(useMaxPriorCompensation
      ? opening.envelopes.filter(row => row.priorDeficitFunding).map(row => row.id) : []);
    const scenario = planCloseFundingScenario(opening, reconstruction.envelopes, priorDeficitIds);
    const retainedScenario = retain(scenario.offsets, scenario.nativeCashOffsets, scenario.releasedFunding);
    if (!retainedScenario) return null;
    const proposedOffsets = retainedScenario.offsets;
    if (proposedOffsets.some(({ bucketId }) => !ordinaryBuckets.has(bucketId))) return null;
    const state = proposedOffsets.length
      ? await getOverview(tx, userId, { asOf, ledgerThrough, proposedOffsets })
      : overview;
    const scenarioFunding = planFixedBudgetRelease(overview, activeFixedFunding, effectiveCutoff, protectedIds, false, nativeBudgetReleasedArs(proposedOffsets, rate));
    const proposal = projection(applyFixedBudgetAllocations(state, scenarioFunding.retained));
    return matchesRecordedObligations(proposal) ? {
      toAssign: proposal.close.toAssignBefore,
      planCoverageGap: proposal.close.planCoverageGapBefore,
      remainingByEnvelope: proposal.close.envelopes.map(({ bucketId, remainingBefore }) => ({ bucketId, remaining: remainingBefore })),
    } : null;
  };
  const fundingReview = requiresOpeningReview ? {
    basis: "recorded_card_coverage_unchanged" as const,
    ifNewFunding: await estimate(false),
    ifPriorDeficitCompensation: plan.blockers.some(({ reason }) => reason === "prior_deficit_funding")
      ? await estimate(true) : null,
  } : null;
  const [year, month] = data.nextMonth.split("-").map(Number);
  const afterNextMonth = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
  const ledgerRevision = await readBudgetMonthCloseLedgerRevision(tx, userId, data.nextMonth,
    cutoffCalendar(data.timeZone).firstLocalInstant(afterNextMonth));
  const stateFingerprint = createHash("sha256").update(JSON.stringify([
    data.reconstruction, data.draft, data.activity, data.cashEvidence, user.fxRateUsdArs?.toString() ?? null, ledgerRevision,
  ])).digest("hex");
  return {
    choiceKey: JSON.stringify(input),
    currency: user.defaultCurrency,
    cutoff: effectiveCutoff,
    stateFingerprint,
    blockers,
    snapshot: {
      cashEvidence: data.cashEvidence ?? null,
      openingBlockers: plan.blockers,
      fundingReview,
      fundingResolution: resolutions && !plan.blockers.length && input.fundingResolution ? {
        ...input.fundingResolution,
        releasedFunding: resolutions.releasedFunding,
        remainingByEnvelope: after.close.envelopes.map(({ bucketId, remainingBefore }) => ({ bucketId, remaining: remainingBefore })),
      } : null,
      offsets: plan.offsets, nativeCashOffsets, fixedFundingReleaseBucketIds: fixedFunding.bucketIds,
      fixedFundingNativeReleaseRebases: fixedFunding.nativeRebases,
      retainedInstallmentFunding: kept?.retained ?? [],
      opening: previousClose || nextMonthReset ? null : opening,
      alreadyClosedAt: previousClose?.confirmedAt.toISOString() ?? null,
      // Store null rather than relying on JSON's behavior for undefined.
      accountComparison: data.accountComparison ?? null,
      cardActivity: reconstruction.cardActivity,
      installments,
      currentBudget: {
        currency: user.defaultCurrency,
        totalSpendable: after.close.totalSpendableBefore,
        toAssignBefore: before.close.toAssignBefore,
        toAssignAfter: plan.blockers.length ? null : after.close.toAssignBefore,
        planCoverageGapAfter: plan.blockers.length ? null : after.close.planCoverageGapBefore,
        realObligationShortfall: after.close.realObligationShortfall,
        carried: after.carried,
      },
      protectedAccountIds: input.protectedAccountIds,
      protectedBuckets: input.protectedBuckets.map(({ bucketId, backingAccountId }) => ({
        bucketId, backingAccountId: backingAccountId ?? null,
      })),
    },
  };
}


/** Preview is read-only. A hash is offered only when the ledger and budget checks pass. */
export async function previewBudgetMonthCloseCandidate(
  db: PrismaClient, userId: string, args: unknown, asOf = new Date(),
) {
  return db.$transaction(async tx => {
    const plan = normalizeBudgetMonthCloseInput(args);
    const candidate = await readBudgetMonthCloseCandidate(tx, userId, plan, asOf);
    const { cutoff, blockers, snapshot } = candidate;
    const canApply = blockers.length === 0;
    return { mode: "read_only" as const, canApply, cutoff: cutoff.toISOString(), blockers, snapshot,
      previewHash: canApply ? budgetMonthCloseRevision(userId, plan.month, candidate.choiceKey, candidate) : null };
  }, { isolationLevel: "RepeatableRead" });
}

export function confirmBudgetMonthClose(db: PrismaClient, userId: string, args: unknown, asOf = new Date()) {
  const input = confirmBudgetMonthCloseInput.parse(args);
  const plan = normalizeBudgetMonthCloseInput(input.plan);
  return persistBudgetMonthClose(db, userId, {
    month: plan.month, choiceKey: JSON.stringify(plan), previewHash: input.previewHash,
  }, (tx, ownerId) => readBudgetMonthCloseCandidate(tx, ownerId, plan, asOf));
}
