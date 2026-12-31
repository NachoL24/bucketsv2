import Decimal from "decimal.js";

import { money } from "@/lib/money";
import { applyFixedBudgetAllocations } from "./fixed-budget-funding";

import { summarizeSpendableBudget } from "./spendable-budget";

type Snapshot = Parameters<typeof summarizeSpendableBudget>[0];
type BudgetInputs = [
  planned: Parameters<typeof summarizeSpendableBudget>[1],
  protection: Parameters<typeof summarizeSpendableBudget>[2],
  confirmed?: Parameters<typeof summarizeSpendableBudget>[3],
  contactOffsets?: Parameters<typeof summarizeSpendableBudget>[4],
];

export type FixedBudgetAllocation = { bucketId: string; amountArs: string };

/**
 * Preview only: virtual ARS assignments do not move cash or designate a
 * native funding source. Never persist the projected firm balance as cash.
 */
export function previewFixedBudgetFunding(
  snapshot: Snapshot,
  allocations: readonly FixedBudgetAllocation[],
  ...[planned, protection, confirmed, contactOffsets]: BudgetInputs
) {
  return previewFixedBudgetAdjustment(snapshot, allocations, false, planned, protection, confirmed, contactOffsets);
}

/** A release/reassignment is a signed adjustment to the ARS plan, not a
 * withdrawal from a native account. Negative adjustments are only generated
 * by the authenticated, coverage-checked dashboard action. */
export function previewFixedBudgetAdjustment(
  snapshot: Snapshot, allocations: readonly FixedBudgetAllocation[], allowRelease: boolean,
  ...[planned, protection, confirmed, contactOffsets]: BudgetInputs
) {
  if (allocations.length === 0 || allocations.length > 100) {
    throw new Error("Indicá entre 1 y 100 sobres para fondear.");
  }
  const ordinary = new Map(snapshot.buckets.filter((b) => !b.isPaymentBucket).map((b) => [b.id, b]));
  const protectedIds = new Set(protection.protectedBuckets.map(({ bucketId }) => bucketId));
  const amounts = new Map<string, string>();
  for (const { bucketId, amountArs } of allocations) {
    if (amounts.has(bucketId)) throw new Error("El sobre está repetido.");
    if (!ordinary.has(bucketId) || protectedIds.has(bucketId)) {
      throw new Error("Elegí un sobre de gastos, no un ahorro ni un sobre de pago.");
    }
    if (!/^-?\d{1,14}(?:\.\d{1,4})?$/.test(amountArs) || money(amountArs).isZero() || (!allowRelease && !money(amountArs).gt(0))) {
      throw new Error("Ingresá un monto positivo en ARS con hasta cuatro decimales.");
    }
    amounts.set(bucketId, amountArs);
  }

  const before = summarizeSpendableBudget(snapshot, planned, protection, confirmed, contactOffsets);
  for (const { bucketId, amountArs } of allocations) {
    if (money(amountArs).isNegative()) {
      const room = before.buckets.find(b => b.id === bucketId)?.releasableArs;
      if (room == null || money(amountArs).negated().gt(room)) {
        throw new Error("No podés devolver más del presupuesto disponible de ese sobre.");
      }
    }
  }
  const after = summarizeSpendableBudget(applyFixedBudgetAllocations(snapshot, allocations), planned, protection, confirmed, contactOffsets);
  return {
    currency: "ARS" as const,
    toAssignBeforeArs: before.toAssignArs,
    toAssignAfterArs: after.toAssignArs,
    missingCoverageArs: after.missingCoverageArs,
    canApply: allowRelease
      ? before.missingCoverageArs !== null && after.missingCoverageArs !== null &&
        before.shortfallBeforeSpendingArs !== null && after.shortfallBeforeSpendingArs !== null &&
        money(after.missingCoverageArs).lte(before.missingCoverageArs) &&
        money(after.shortfallBeforeSpendingArs).lte(before.shortfallBeforeSpendingArs)
      : after.missingCoverageArs === "0" && after.shortfallBeforeSpendingArs === "0",
    buckets: allocations.map(({ bucketId, amountArs }) => {
      const previous = before.buckets.find((b) => b.id === bucketId)!;
      const projected = after.buckets.find((b) => b.id === bucketId)!;
      const overage = previous.estimatedBudgetArs === null ? null
        : Decimal.min(Decimal.max(0, amountArs), Decimal.max(0, money(previous.estimatedBudgetArs).neg()));
      return { bucketId, amountArs, clearsOverageArs: overage?.toString() ?? null,
        plannedBeforeArs: previous.estimatedBudgetArs, plannedAfterArs: projected.estimatedBudgetArs,
        spendableAfterArs: projected.spendableArs };
    }),
  };
}
