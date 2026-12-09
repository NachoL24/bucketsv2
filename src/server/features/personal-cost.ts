import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import Decimal from "decimal.js";
export const neutralFinancialSources = new Set([
  "recovery",
  "contact_settlement",
  "contact_reversal",
]);
export function personalCost(row: {
  type: string;
  source: string;
  amountFrom: { toString(): string } | null;
  amountTo: { toString(): string } | null;
  aRecuperar: { toString(): string } | null;
  bucketDelta: { toString(): string } | null;
  currencyFrom: string | null;
  currencyTo: string | null;
  bucket?: { currency: string } | null;
}) {
  if (row.source === NONCASH_RECONCILIATION && row.bucket)
    return { currency: row.bucket.currency, amount: new Decimal(row.bucketDelta?.toString() ?? "0").negated() };
  if (row.source === "recovery_cancellation" && row.currencyTo)
    return { currency: row.currencyTo, amount: new Decimal(row.amountTo?.toString() ?? "0") };
  if (row.type === "purchase_refund") {
    const currency = row.currencyFrom ?? row.currencyTo;
    return currency ? { currency, amount: new Decimal((row.amountFrom ?? row.amountTo)?.toString() ?? "0").minus(row.aRecuperar?.toString() ?? "0").negated() } : null;
  }
  if (
    neutralFinancialSources.has(row.source) ||
    !["expense", "credit_expense", "contact_expense"].includes(row.type)
  )
    return null;
  const currency =
    row.type === "contact_expense"
      ? row.bucket?.currency
      : (row.currencyFrom ?? row.currencyTo);
  if (!currency) return null;
  return {
    currency,
    amount:
      row.type === "contact_expense"
        ? new Decimal(row.bucketDelta?.toString() ?? "0").negated()
        : new Decimal(
            (row.amountFrom ?? row.amountTo)?.toString() ?? "0",
          ).minus(row.aRecuperar?.toString() ?? "0"),
  };
}
