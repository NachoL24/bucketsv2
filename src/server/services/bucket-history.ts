import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import Decimal from "decimal.js";

import { money, fxConvert } from "@/lib/money";
import { hasCategorySliceBreakdown } from "./balances";

import { bucketPeriodKey, DEFAULT_BUCKET_TIME_ZONE } from "./buckets";

interface PeriodRow {
  periodStart: string;
  allocated: { toString(): string } | string | number;
  // Multi-moneda: de qué pozo salió. Ausente o == moneda del sobre ⇒ firme (1:1).
  sourceCurrency?: string;
  indicativeRate?: { toString(): string } | string | number | null;
}
interface MovementRow {
  type: string;
  source?: string;
  bucketId: string | null;
  bucketFromId?: string | null;
  bucketToId?: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  occurredAt: string | Date;
  bucketDelta?: { toString(): string } | string | number | null;
  bucketCoveredDelta?: { toString(): string } | string | number | null;
  reserveDelta?: { toString(): string } | string | number | null;
  reserveCurrency?: string | null;
  currencyFrom?: string | null;
  currencyTo?: string | null;
  fxRate?: { toString(): string } | string | number | null;
}
export interface HistoryRow {
  month: string;
  allocated: string;
  spent: string;
  transferred: string;
  available: string;
  openingAdjustment?: string;
  restartAdjustment?: string;
  noncashExpenseAdjustment?: string;
}

// Gasto del bucket como categoría, en la moneda del sobre. Marcado: |bucketDelta|
// + |reserveDelta| convertido con el fxRate congelado del movimiento. Legado:
// expense usa amountFrom; credit_expense usa amountTo.
function spentAmount(m: MovementRow, bucketCurrency?: string): Decimal {
  // Cualquier tipo con bucketDelta explícito es "marcado": expense con split tiene
  // bucketDelta = −(mi parte) y reserveDelta null → debe usar |bucketDelta|, no amountFrom.
  // Un expense viejo sin split tiene bucketDelta = −amountFrom → |bucketDelta| = amountFrom → mismo resultado.
  const marked = (m.type === "expense" || m.type === "credit_expense" || m.source === "recovery_cancellation") && hasCategorySliceBreakdown(m);
  if (marked && bucketCurrency) {
    const firm = money(String(m.bucketDelta ?? "0")).abs();
    const res = money(String(m.reserveDelta ?? "0")).abs();
    const rate = m.fxRate == null ? new Decimal(0) : money(String(m.fxRate));
    const resValue = m.reserveCurrency && !res.isZero()
      ? fxConvert(res, m.reserveCurrency, bucketCurrency, rate.isZero() ? new Decimal(1) : rate)
      : new Decimal(0);
    return firm.plus(resValue);
  }
  if (m.type === "expense") return money(String(m.amountFrom ?? "0"));
  if (m.type === "credit_expense") return money(String(m.amountTo ?? "0"));
  return new Decimal(0);
}

// Grilla mensual de un bucket: asignado (de bucket_periods), gastado (de movimientos)
// y disponible cumulativo (arrastre derivado, sin cron). Más nuevo primero.
export function bucketHistory(
  periods: PeriodRow[],
  movements: MovementRow[],
  bucketId: string,
  bucketCurrency?: string,
  openingResets: ReadonlySet<string> = new Set(),
  timeZone = DEFAULT_BUCKET_TIME_ZONE,
  restartOffsets: readonly { openingMonth: string; currency: string; amount: string; referenceRate: string | null }[] = [],
): HistoryRow[] {
  // Puede haber VARIAS filas por mes (firme + reservas en otra moneda): se acumulan,
  // convirtiendo las reservas a la moneda del sobre por su cotización (igual que
  // bucketAvailableFromPeriods). Filas firmes (o sin moneda) van 1:1.
  const allocByMonth = new Map<string, Decimal>();
  for (const p of periods) {
    const amount = money(String(p.allocated));
    let contribution = amount;
    if (bucketCurrency && p.sourceCurrency && p.sourceCurrency !== bucketCurrency) {
      const rate = money(String(p.indicativeRate ?? "0"));
      contribution = rate.gt(0)
        ? fxConvert(amount, p.sourceCurrency, bucketCurrency, rate)
        : new Decimal(0);
    }
    allocByMonth.set(
      p.periodStart,
      (allocByMonth.get(p.periodStart) ?? new Decimal(0)).plus(contribution),
    );
  }

  const noncashByMonth = new Map<string, Decimal>();
  const spentByMonth = new Map<string, Decimal>();
  const transferredByMonth = new Map<string, Decimal>();
  for (const m of movements) {
    const key = bucketPeriodKey(m.occurredAt, timeZone);
    if (m.type === "bucket_exchange") {
      let transfer = new Decimal(0);
      const from = money(String(m.amountFrom ?? "0")), to = money(String(m.amountTo ?? "0"));
      const value = (amount: Decimal, currency: string | null | undefined) => {
        if (!bucketCurrency || !currency || currency === bucketCurrency) return amount;
        return currency === m.currencyFrom ? amount.times(to).div(from) : amount.times(from).div(to);
      };
      if (m.bucketFromId === bucketId) transfer = transfer.minus(value(from, m.currencyFrom));
      if (m.bucketToId === bucketId) transfer = transfer.plus(value(to, m.currencyTo));
      if (!transfer.isZero()) transferredByMonth.set(key, (transferredByMonth.get(key) ?? new Decimal(0)).plus(transfer));
      continue;
    }
    if (m.bucketId !== bucketId) continue;
    if (m.source === NONCASH_RECONCILIATION) {
      const adjustment = money(String(m.bucketDelta ?? 0)).negated();
      noncashByMonth.set(key, (noncashByMonth.get(key) ?? money(0)).plus(adjustment));
      continue;
    }
    const amt = spentAmount(m, bucketCurrency);
    if (amt.isZero()) continue;
    spentByMonth.set(key, (spentByMonth.get(key) ?? new Decimal(0)).plus(amt));
  }

  const restartedByMonth = new Map<string, Decimal>();
  for (const row of restartOffsets) {
    let amount = money(row.amount);
    if (bucketCurrency && bucketCurrency !== row.currency) {
      if (row.referenceRate === null) throw new Error("Missing stored FX rate for restart");
      amount = fxConvert(amount, row.currency, bucketCurrency, money(row.referenceRate));
    }
    restartedByMonth.set(row.openingMonth, (restartedByMonth.get(row.openingMonth) ?? money(0)).plus(amount));
  }
  const months = Array.from(
    new Set([...allocByMonth.keys(), ...spentByMonth.keys(), ...noncashByMonth.keys(), ...transferredByMonth.keys(), ...restartedByMonth.keys(), ...openingResets]),
  ).sort();

  let running = new Decimal(0);
  const asc: HistoryRow[] = months.map((month) => {
    const allocated = allocByMonth.get(month) ?? new Decimal(0);
    const cashBackedSpent = spentByMonth.get(month) ?? new Decimal(0);
    const noncashExpenseAdjustment = noncashByMonth.get(month);
    const transferred = transferredByMonth.get(month) ?? new Decimal(0);
    // A close does not reclassify past spending, funding or bank activity.
    // Clear carry on the opening row, not in the previous month's history.
    const openingAdjustment = openingResets.has(month) ? running.neg().toFixed() : undefined;
    if (openingAdjustment !== undefined) running = new Decimal(0);
    const restart = restartedByMonth.get(month);
    // Carry and spendable balances are budget slices, not the personal-cost report.
    running = running.plus(allocated).minus(cashBackedSpent).plus(transferred).plus(restart ?? 0);
    return {
      month,
      allocated: allocated.toString(),
      spent: cashBackedSpent.plus(noncashExpenseAdjustment ?? 0).toString(),
      ...(noncashExpenseAdjustment ? { noncashExpenseAdjustment: noncashExpenseAdjustment.toFixed() } : {}),
      transferred: transferred.toString(),
      available: running.toString(),
      ...(openingAdjustment !== undefined ? { openingAdjustment } : {}),
      ...(restart !== undefined ? { restartAdjustment: restart.toFixed() } : {}),
    };
  });

  return asc.reverse();
}
