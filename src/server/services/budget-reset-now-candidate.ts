import type { Prisma, PrismaClient } from "@prisma/client";
import { fxConvert, money, sum } from "@/lib/money";
import { budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { readBudgetInputs } from "../mcp/spendable-budget";
import { computeBudgetHolds } from "./budget-holds";
import { localBudgetMonths, previewBudgetClose } from "./budget-close-preview";
import { planBudgetResetNow } from "./budget-reset-now-plan";
import { keepInstallmentFunds } from "./budget-reset-now-reserves";
import { decodeBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { getOverview } from "./overview";
import { applyFixedBudgetAllocations, planFixedBudgetRelease, readActiveFixedBudgetAllocations } from "./fixed-budget-funding";

// Internal exact simulation. This interface cannot change the ledger.
export async function readBudgetResetNowCandidate(
  tx: Prisma.TransactionClient, userId: string, args: unknown, asOf: Date,
) {
  const protection = budgetCloseProtectionInput.parse(args);
  const { defaultCurrency: currency, timezone: timeZone } = await tx.user.findUniqueOrThrow({
    where: { id: userId }, select: { defaultCurrency: true, timezone: true },
  });
  const { currentMonth } = localBudgetMonths(asOf, timeZone);
  const ledgerThrough = { instant: asOf, periodStart: new Date(`${currentMonth}-01T00:00:00.000Z`) };
  const { overview, planned, confirmedCards, contactOffsets } =
    await readBudgetInputs(tx, userId, [], true, asOf, undefined, ledgerThrough, true);
  const activeFixedFunding = await readActiveFixedBudgetAllocations(tx, userId, asOf);
  const withFixedFunding = applyFixedBudgetAllocations(overview, activeFixedFunding);
  const before = previewBudgetClose(withFixedFunding, planned, protection, { currency, timeZone }, asOf, confirmedCards, contactOffsets);
  if (before.valuationIncomplete) return { status: "MISSING_BUDGET_REFERENCE" as const, before };
  const { ordinary, plannedByCategory, rate } = computeBudgetHolds(overview, planned, protection, currency, confirmedCards, undefined, contactOffsets);
  const protectedIds = new Set(protection.protectedBuckets.map(row => row.bucketId));
  const fixedFunding = planFixedBudgetRelease(overview, activeFixedFunding, asOf, protectedIds, true);
  const retained = keepInstallmentFunds(ordinary, plannedByCategory, currency, rate);
  const { offsets, nativeCashOffsets } = planBudgetResetNow(overview.buckets, overview.settledEnvelopePositions ?? [], protectedIds, retained);
  const format = { formatVersion: 1, snapshot: { offsets, nativeCashOffsets } };
  try {
    decodeBudgetMonthCloseOffsets(format);
    decodeBudgetMonthCloseOffsets(format, "nativeCashOffsets");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "PRECONDITION_FAILED") throw error;
    return { status: "UNSUPPORTED_ADJUSTMENT_SIZE" as const, before };
  }
  const projected = await getOverview(tx, userId, {
    asOf, ledgerThrough, proposedOffsets: offsets, proposedNativeCashOffsets: nativeCashOffsets,
  });
  const after = previewBudgetClose(applyFixedBudgetAllocations(projected, fixedFunding.retained), planned, protection, { currency, timeZone }, asOf, confirmedCards, contactOffsets);
  const sameObligations = JSON.stringify(before.carried) === JSON.stringify(after.carried);
  const sameAccounts = overview.accounts.every((account, i) => {
    const other = projected.accounts[i];
    return other?.id === account.id && other.balance === account.balance;
  });
  const sameSpendable = before.close.totalSpendableBefore === after.close.totalSpendableBefore;
  const estimate = after.close.toAssignBefore;
  // An installment funded with a different native currency is rounded up to
  // the smallest storable slice. Only that exact retained surplus is assigned.
  const nativeRoundingSurplus = sum([...retained].map(([id, slices]) => {
    const value = sum(Object.entries(slices).map(([from, amount]) =>
      rate ? fxConvert(money(amount), from, currency, rate) : money(amount)));
    const excess = value.minus(plannedByCategory.get(id) ?? 0);
    return excess.gt(0) ? excess : money(0);
  }));
  const theoretical = before.close.toAssignAfter;
  const adjusted = theoretical === null ? null : money(theoretical).minus(nativeRoundingSurplus);
  const expected = adjusted?.lt(0) ? money(0) : adjusted;
  const matchesWithinCent = estimate !== null && expected !== null && money(estimate).minus(expected).abs().lt("0.01");
  const safe = !after.valuationIncomplete && sameObligations && sameAccounts && sameSpendable && matchesWithinCent;
  const beforeById = new Map(overview.buckets.map(row => [row.id, row]));
  const afterById = new Map(projected.buckets.map(row => [row.id, row]));
  const details = Array.from(new Set(offsets.map(row => row.bucketId))).map(id => ({
    bucketId: id,
    name: beforeById.get(id)!.name,
    currency: beforeById.get(id)!.currency,
    balanceBefore: beforeById.get(id)!.available,
    balanceAfter: afterById.get(id)!.available,
    nativeAdjustments: offsets.filter(row => row.bucketId === id).map(({ currency, amount }) => ({ currency, amount })),
    keptForInstallments: retained.get(id) ?? {},
  }));
  return { fixedFundingReleased: fixedFunding.bucketIds.length > 0, fixedFundingReleaseBucketIds: fixedFunding.bucketIds, status: safe ? "READY_FOR_REVIEW" as const : "DIFFERENCE_REQUIRES_REVIEW" as const,
    before, after, offsets, nativeCashOffsets, retained: Object.fromEntries(retained), details,
    nativeCash: { before: overview.toAssign, after: projected.toAssign } };
}

export function previewBudgetResetNow(db: PrismaClient, userId: string, args: unknown, asOf = new Date()) {
  return db.$transaction(tx => readBudgetResetNowCandidate(tx, userId, args, asOf), { isolationLevel: "RepeatableRead" });
}
