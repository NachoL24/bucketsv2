import Decimal from "decimal.js";

import { money, roundMoney } from "@/lib/money";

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
  if (allocations.length === 0 || allocations.length > 100) {
    throw new Error("Indicá entre 1 y 100 sobres para fondear.");
  }
  const ordinary = new Map(snapshot.buckets.filter((b) => !b.isPaymentBucket).map((b) => [b.id, b]));
  const protectedIds = new Set(protection.protectedBuckets.map(({ bucketId }) => bucketId));
  const amounts = new Map<string, string>();
  for (const { bucketId, amountArs } of allocations) {
    if (amounts.has(bucketId)) throw new Error("El sobre está repetido.");
    if (ordinary.get(bucketId)?.currency !== "ARS" || protectedIds.has(bucketId)) {
      throw new Error("Elegí un sobre de gastos en ARS, no un ahorro ni un sobre de pago.");
    }
    if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(amountArs) || !money(amountArs).gt(0)) {
      throw new Error("Ingresá un monto positivo en ARS con hasta cuatro decimales.");
    }
    amounts.set(bucketId, amountArs);
  }

  const before = summarizeSpendableBudget(snapshot, planned, protection, confirmed, contactOffsets);
  const after = summarizeSpendableBudget({
    ...snapshot,
    buckets: snapshot.buckets.map((bucket) => {
      const amount = amounts.get(bucket.id);
      if (!amount) return bucket;
      const firm = roundMoney(money(bucket.firm).plus(amount)).toString();
      // The production calculator uses firm + currency slices. This value
      // belongs only to the hypothetical snapshot, not the operating ledger.
      return { ...bucket, firm };
    }),
  }, planned, protection, confirmed, contactOffsets);
  return {
    currency: "ARS" as const,
    toAssignBeforeArs: before.toAssignArs,
    toAssignAfterArs: after.toAssignArs,
    missingCoverageArs: after.missingCoverageArs,
    canApply: after.missingCoverageArs === "0" && after.shortfallBeforeSpendingArs === "0",
    buckets: allocations.map(({ bucketId, amountArs }) => {
      const previous = before.buckets.find((b) => b.id === bucketId)!;
      const projected = after.buckets.find((b) => b.id === bucketId)!;
      const overage = previous.estimatedBudgetArs === null ? null
        : Decimal.min(amountArs, Decimal.max(0, money(previous.estimatedBudgetArs).neg()));
      return { bucketId, amountArs, clearsOverageArs: overage?.toString() ?? null,
        plannedBeforeArs: previous.estimatedBudgetArs, plannedAfterArs: projected.estimatedBudgetArs,
        spendableAfterArs: projected.spendableArs };
    }),
  };
}
