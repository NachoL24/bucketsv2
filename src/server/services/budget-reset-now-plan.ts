import { money } from "@/lib/money";
import { planNativeCashCloseOffsets } from "./budget-month-close-offsets";

export type EnvelopePosition = {
  id: string;
  currency: "ARS" | "USD";
  firm: string;
  reserves: Record<string, string>;
  isPaymentBucket: boolean;
};

// A restart uses the current slice balances, not a reconstructed month. Keep
// signed slices in native currency; converting them would change FX exposure.
export function planBudgetResetNow(
  buckets: readonly EnvelopePosition[],
  settledBuckets: readonly EnvelopePosition[],
  protectedBucketIds: ReadonlySet<string>,
  retainedByBucket: ReadonlyMap<string, Record<string, string>> = new Map(),
) {
  const settledById = new Map(settledBuckets.map(row => [row.id, row]));
  const included = buckets.filter(row => !row.isPaymentBucket && !protectedBucketIds.has(row.id));
  const offsets = included.flatMap(row => {
    const retained = retainedByBucket.get(row.id) ?? {};
    const balance = { ...row.reserves, [row.currency]: row.firm };
    return Object.entries(balance).map(([currency, current]) => ({
      bucketId: row.id, currency, amount: money(retained[currency] ?? "0").minus(money(current)).toFixed(),
    }));
  }).filter(({ amount }) => !money(amount).isZero()).sort((a, b) =>
    a.bucketId.localeCompare(b.bucketId) || a.currency.localeCompare(b.currency));
  const nativeCashOffsets = planNativeCashCloseOffsets(offsets, included.map(row => {
    const settled = settledById.get(row.id);
    if (!settled || settled.currency !== row.currency || settled.isPaymentBucket) {
      throw new Error("Missing matching settled cash position for budget restart");
    }
    return { id: row.id, currency: row.currency, closingSettledLedger: { firm: settled.firm, reserves: settled.reserves } };
  }));
  return { offsets, nativeCashOffsets };
}
