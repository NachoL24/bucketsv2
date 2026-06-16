import Decimal from "decimal.js";
import { toZonedTime, format } from "date-fns-tz";

import { money } from "@/lib/money";

const TZ = "America/Argentina/Buenos_Aires";

interface PeriodRow {
  periodStart: string;
  allocated: { toString(): string } | string | number;
  // Multi-moneda: de qué pozo salió. Ausente o == moneda del sobre ⇒ firme (1:1).
  sourceCurrency?: string;
  indicativeRate?: { toString(): string } | string | number | null;
}
interface MovementRow {
  type: string;
  bucketId: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  occurredAt: string | Date;
}
export interface HistoryRow {
  month: string;
  allocated: string;
  spent: string;
  available: string;
}

function monthKey(d: string | Date): string {
  return format(toZonedTime(new Date(d), TZ), "yyyy-MM-01");
}

// Gasto del bucket como categoría: expense usa amountFrom; credit_expense usa amountTo.
function spentAmount(m: MovementRow): Decimal {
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
): HistoryRow[] {
  // Puede haber VARIAS filas por mes (firme + reservas en otra moneda): se acumulan,
  // convirtiendo las reservas a la moneda del sobre por su cotización (igual que
  // bucketAvailableFromPeriods). Filas firmes (o sin moneda) van 1:1.
  const allocByMonth = new Map<string, Decimal>();
  for (const p of periods) {
    const amount = money(String(p.allocated));
    const isReservation =
      bucketCurrency !== undefined &&
      p.sourceCurrency !== undefined &&
      p.sourceCurrency !== bucketCurrency;
    const contribution = isReservation
      ? amount.times(p.indicativeRate == null ? new Decimal(0) : money(String(p.indicativeRate)))
      : amount;
    allocByMonth.set(
      p.periodStart,
      (allocByMonth.get(p.periodStart) ?? new Decimal(0)).plus(contribution),
    );
  }

  const spentByMonth = new Map<string, Decimal>();
  for (const m of movements) {
    if (m.bucketId !== bucketId) continue;
    const amt = spentAmount(m);
    if (amt.isZero()) continue;
    const k = monthKey(m.occurredAt);
    spentByMonth.set(k, (spentByMonth.get(k) ?? new Decimal(0)).plus(amt));
  }

  const months = Array.from(
    new Set([...allocByMonth.keys(), ...spentByMonth.keys()]),
  ).sort();

  let running = new Decimal(0);
  const asc: HistoryRow[] = months.map((month) => {
    const allocated = allocByMonth.get(month) ?? new Decimal(0);
    const spent = spentByMonth.get(month) ?? new Decimal(0);
    running = running.plus(allocated).minus(spent);
    return {
      month,
      allocated: allocated.toString(),
      spent: spent.toString(),
      available: running.toString(),
    };
  });

  return asc.reverse();
}
