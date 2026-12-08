import Decimal from "decimal.js";
import { money, fxConvert, sum } from "@/lib/money";
import type { EnvelopePosition } from "./budget-reset-now-plan";

// The same unposted installments are reserved globally by the budget engine.
// Retain the backed share in its category for payment/funding flows as well;
// do not manufacture funding for a category that had less than it needed.
export function keepInstallmentFunds(
  buckets: readonly EnvelopePosition[],
  plans: ReadonlyMap<string, Decimal>,
  currency: "ARS" | "USD",
  rate: Decimal | null,
) {
  const convert = (value: Decimal, from: string, to: string) => {
    if (from === to || value.isZero()) return value;
    if (!rate?.gt(0)) throw new Error("Missing rate for installment funding");
    return fxConvert(value, from, to, rate);
  };
  return new Map(buckets.flatMap(row => {
    const planned = plans.get(row.id);
    if (!planned?.gt(0) || row.isPaymentBucket) return [];
    const slices = [[row.currency, row.firm], ...Object.entries(row.reserves).sort(([a], [b]) => a.localeCompare(b))];
    let remaining = Decimal.max(0, Decimal.min(planned,
      sum(slices.map(([from, value]) => convert(money(value), from, currency)))));
    const retained: Record<string, string> = {};
    for (const [from, raw] of slices) {
      if (remaining.lte(0)) break;
      const value = money(raw);
      if (value.lte(0)) continue;
      // Preserve at least the required funds at the precision of native slices.
      const amount = Decimal.min(value, convert(remaining, currency, from).toDecimalPlaces(4, Decimal.ROUND_UP));
      retained[from] = amount.toFixed();
      remaining = remaining.minus(convert(amount, from, currency));
    }
    return [[row.id, retained] as const];
  }));
}
