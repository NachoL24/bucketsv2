import { toZonedTime, format } from "date-fns-tz";

const TZ = "America/Argentina/Buenos_Aires";

// Primer día del mes actual en TZ AR, como Date a medianoche UTC del YYYY-MM-01.
// Se guarda en bucket_periods.period_start (columna DATE). Alinea con monthKey()
// de bucket-history (mismo TZ), así fondeo y gasto del mismo mes caen en la misma fila.
export function currentPeriodStart(now: Date = new Date()): Date {
  const ym = format(toZonedTime(now, TZ), "yyyy-MM");
  return new Date(`${ym}-01T00:00:00.000Z`);
}
