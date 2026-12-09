import Decimal from "decimal.js";
import { fxConvert, money, sum } from "@/lib/money";

type Slice = { bucketId: string; currency: string; amount: string };
type Envelope = { id: string; currency: string; firm: string; reserves: Record<string, string> };

const key = (row: Slice) => `${row.bucketId}:${row.currency}`;

/** Retain existing funding for unposted installments, by reducing the historical
 * release in its original currencies. Never undo explicit deficit compensation
 * or allocate new money. Posted/previously consumed charges are excluded by the
 * caller's planned-by-category calculation. */
export function retainCloseInstallmentFunding(
  buckets: readonly Envelope[],
  plans: ReadonlyMap<string, Decimal>,
  offsets: Slice[],
  nativeCashOffsets: Slice[],
  releasedFunding: Slice[],
  currency: "ARS" | "USD",
  rate: Decimal | null,
) {
  const convert = (value: Decimal, from: string, to: string) => {
    if (from === to || value.isZero()) return value;
    if (!rate?.gt(0)) return null;
    return fxConvert(value, from, to, rate);
  };
  const cash = new Map(nativeCashOffsets.map(row => [key(row), money(row.amount)]));
  const priorDeficit = new Map(releasedFunding.map(row => [key(row), money(row.amount)]));
  const compensationByBucket = new Map<string, Slice[]>();
  for (const row of releasedFunding) {
    const rows = compensationByBucket.get(row.bucketId) ?? [];
    rows.push(row);
    compensationByBucket.set(row.bucketId, rows);
  }
  const byBucket = new Map<string, Slice[]>();
  for (const offset of offsets) {
    if (!byBucket.has(offset.bucketId)) byBucket.set(offset.bucketId, []);
    byBucket.get(offset.bucketId)!.push(offset);
  }
  const retained: Slice[] = [];
  for (const bucket of buckets) {
    const planned = plans.get(bucket.id);
    const rows = byBucket.get(bucket.id);
    if (!planned?.gt(0) || !rows?.length) continue;
    const signed = { ...bucket.reserves, [bucket.currency]: bucket.firm };
    const current = Object.entries(signed).map(([from, value]) => convert(money(value), from, currency));
    const changes = rows.map(row => convert(money(row.amount), row.currency, currency));
    const compensation = (compensationByBucket.get(bucket.id) ?? []).map(row => convert(money(row.amount), row.currency, currency));
    if (current.some(v => v === null) || changes.some(v => v === null) || compensation.some(v => v === null)) return null;
    const original = sum(current.map(v => v!));
    const target = Decimal.max(0, Decimal.min(planned, original.minus(sum(compensation.map(v => v!)))));
    let shortfall = target.minus(original.plus(sum(changes.map(v => v!))));
    if (!target.gt(0) || !shortfall.gt(0)) continue;
    for (const row of rows) {
      // Offset lists are sorted, making the chosen native slices stable.
      const amount = money(row.amount).negated();
      const cashAmount = (cash.get(key(row)) ?? money(0)).negated();
      const maximum = Decimal.min(amount, cashAmount).minus(priorDeficit.get(key(row)) ?? 0);
      if (!maximum.gt(0)) continue;
      const needed = convert(shortfall, currency, row.currency);
      if (needed === null) return null;
      const kept = Decimal.min(maximum, needed.toDecimalPlaces(4, Decimal.ROUND_UP));
      if (!kept.gt(0)) continue;
      retained.push({ ...row, amount: kept.toFixed() });
      shortfall = shortfall.minus(convert(kept, row.currency, currency)!);
      if (!shortfall.gt(0)) break;
    }
  }
  const bySlice = new Map(retained.map(row => [key(row), money(row.amount)]));
  const reduceRelease = (rows: Slice[]) => rows.flatMap(row => {
    const amount = money(row.amount).plus(bySlice.get(key(row)) ?? 0);
    return amount.isZero() ? [] : [{ ...row, amount: amount.toFixed() }];
  });
  return { retained, offsets: reduceRelease(offsets), nativeCashOffsets: reduceRelease(nativeCashOffsets) };
}
