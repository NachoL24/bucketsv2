import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";

import { money, sum, fxConvert } from "@/lib/money";

// Cálculo de balances DERIVADOS de los movimientos (§2.2). No se almacenan.
// Para V1 (un solo usuario dogfooding) reducimos en TS; si se vuelve caro,
// materializamos una vista en V1.1 (spec §2.2).

// Pata mínima que necesitan los reducers. Los montos llegan como Prisma.Decimal
// (objeto con toString), string o number — los normalizamos con money(String(v)).
export interface MovementLeg {
  type: string;
  accountFromId: string | null;
  accountToId: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  currencyTo: string | null;
  bucketId: string | null;
  bucketFromId: string | null;
  bucketToId: string | null;
  bucketDelta: { toString(): string } | string | number | null;
  reserveDelta: { toString(): string } | string | number | null;
  reserveCurrency: string | null;
  fxRate: { toString(): string } | string | number | null;
  /** Moneda del bucket primario (bucketId). Prisma: `bucket: { select: { currency } }` aplanado por el caller. */
  bucketCurrency: string | null;
}

function dec(v: MovementLeg["amountFrom"]): Decimal {
  if (v === null || v === undefined) return new Decimal(0);
  return money(String(v));
}

// Balance de una cuenta = lo que entra (accountTo, +amountTo) menos lo que sale
// (accountFrom, -amountFrom). Cubre income/expense/transfer/exchange. Los tipos
// de crédito (credit_payment invierte la pata accountTo) se suman en su slice.
export function accountBalance(
  movements: MovementLeg[],
  accountId: string,
): Decimal {
  let bal = new Decimal(0);
  for (const m of movements) {
    if (m.accountFromId === accountId) bal = bal.minus(dec(m.amountFrom));
    if (m.accountToId === accountId) {
      // credit_payment baja la deuda de la tarjeta: la pata accountTo se invierte.
      // El resto (income/transfer/exchange entrante, credit_expense que SUBE la
      // deuda) suma amountTo.
      if (m.type === "credit_payment") bal = bal.minus(dec(m.amountTo));
      else bal = bal.plus(dec(m.amountTo));
    }
  }
  return bal;
}

// Balance de un bucket = delta del bucket primario (income +, expense -) más lo
// que entra por bucket_transfer (bucketTo) menos lo que sale (bucketFrom).
// Los tipos de crédito se suman en su slice.
export function bucketBalance(
  movements: MovementLeg[],
  bucketId: string,
): Decimal {
  let bal = new Decimal(0);
  for (const m of movements) {
    // Los tipos de crédito tocan DOS buckets con signos opuestos y un solo monto;
    // no se pueden expresar con la única columna bucket_delta, así que se calculan
    // type-aware desde amountTo/amountFrom.
    if (m.type === "credit_expense") {
      if (m.bucketId === bucketId) bal = bal.minus(dec(m.amountTo)); // categoría baja
      if (m.bucketToId === bucketId) bal = bal.plus(dec(m.amountTo)); // reserve sube
      continue;
    }
    if (m.type === "credit_payment") {
      if (m.bucketFromId === bucketId) bal = bal.minus(dec(m.amountFrom)); // reserve baja
      continue;
    }
    if (m.bucketId === bucketId) bal = bal.plus(dec(m.bucketDelta));
    if (m.bucketToId === bucketId) bal = bal.plus(dec(m.bucketDelta));
    if (m.bucketFromId === bucketId) bal = bal.minus(dec(m.bucketDelta));
  }
  return bal;
}

// Disponible de un sobre = lo asignado (Σ bucket_periods.allocated) + el efecto neto
// de los movimientos sobre ese bucket (gasto −, transfer ±, crédito). El ingreso ya
// no aporta a buckets (entra a "Para asignar").
export function bucketAvailable(
  movements: MovementLeg[],
  bucketId: string,
  allocatedTotal: { toString(): string } | string | number,
): Decimal {
  return money(String(allocatedTotal)).plus(bucketBalance(movements, bucketId));
}

// "Para asignar" de UNA moneda = plata real (cuentas bank/wallet/cash) menos lo ya
// repartido en sobres. Derivado; el caller agrupa por moneda.
export function toAssign(
  realAccountBalances: Array<{ toString(): string } | string | number>,
  bucketAvailables: Array<{ toString(): string } | string | number>,
): Decimal {
  return sum(realAccountBalances.map(String)).minus(
    sum(bucketAvailables.map(String)),
  );
}

// Fila de un período de fondeo. El allocated viene en la moneda de origen
// (sourceCurrency). El indicative_rate es la cotización a la moneda del sobre
// (unidades del sobre por unidad de origen). Si source == moneda del sobre,
// la fila es "firme" y se toma 1:1 sin importar el rate.
export interface PeriodRow {
  sourceCurrency: string;
  allocated: { toString(): string } | string | number;
  indicativeRate: { toString(): string } | string | number | null;
}

// "Para asignar" por moneda = real(moneda) − Σ allocated cuyo source = esa moneda
// − Σ efecto de movimientos sobre los sobres de esa moneda. El allocated ya viene en
// su moneda de origen. El término del efecto evita que gastar de un sobre mueva el
// "Para asignar" (el gasto baja real y disponible por igual).
export function toAssignByCurrency(
  realByCurrency: Array<{ currency: string; balance: { toString(): string } | string | number }>,
  sourcedAllocations: Array<{ sourceCurrency: string; allocated: { toString(): string } | string | number }>,
  bucketEffects: Array<{ currency: string; effect: { toString(): string } | string | number }> = [],
): Array<{ currency: string; amount: string }> {
  return realByCurrency.map(({ currency, balance }) => {
    const assigned = sourcedAllocations
      .filter((a) => a.sourceCurrency === currency)
      .reduce((acc, a) => acc.plus(money(String(a.allocated))), new Decimal(0));
    const effect = bucketEffects
      .filter((e) => e.currency === currency)
      .reduce((acc, e) => acc.plus(money(String(e.effect))), new Decimal(0));
    return { currency, amount: money(String(balance)).minus(assigned).minus(effect).toString() };
  });
}

export const LEG_SELECT = {
  type: true,
  accountFromId: true,
  accountToId: true,
  amountFrom: true,
  amountTo: true,
  currencyTo: true,
  bucketId: true,
  bucketFromId: true,
  bucketToId: true,
  bucketDelta: true,
  reserveDelta: true,
  reserveCurrency: true,
  fxRate: true,
  bucket: { select: { currency: true } },
} as const;

/** Aplana el select de Prisma a MovementLeg (bucket.currency → bucketCurrency). */
export function toLeg(m: {
  bucket: { currency: string } | null;
  [k: string]: unknown;
}): MovementLeg {
  const { bucket, ...rest } = m;
  return { ...(rest as Omit<MovementLeg, "bucketCurrency">), bucketCurrency: bucket?.currency ?? null };
}

/** Efectos de los movimientos sobre un bucket, separados por slice de moneda. */
export interface BucketSlices {
  firm: Decimal;
  reserves: Record<string, Decimal>;
}

function addReserve(s: BucketSlices, ccy: string, amt: Decimal) {
  if (amt.isZero()) return;
  s.reserves[ccy] = (s.reserves[ccy] ?? new Decimal(0)).plus(amt);
}

/** Suma amt al slice que corresponda: firme si ccy es la del bucket, reserva si no. */
function addSlice(s: BucketSlices, bucketCurrency: string, ccy: string, amt: Decimal) {
  if (ccy === bucketCurrency) s.firm = s.firm.plus(amt);
  else addReserve(s, ccy, amt);
}

// Efectos por slice. Reglas (spec 2026-07-04 §3-§4):
// - Marcado (reserveDelta/bucketDelta nuevos): bucketDelta = firme del bucket
//   primario; reserveDelta = slice reserveCurrency del bucket primario.
// - credit_expense: el bucket de pago (bucketToId) recibe los MISMOS slices que
//   entrega la categoría (regla de oro) + la diferencia del split como firme en
//   moneda tarjeta. Legado (sin marca): amountTo a ambos, como siempre.
// - credit_payment: firme del bucket de pago baja por amountFrom (sin cambios).
// - bucket_transfer / expense legado: bucketDelta firme (sin cambios).
// Precondición: bucketId ≠ bucketToId en credit_expense (la categoría nunca es el bucket de pago; lo garantiza assertNotPaymentBucket).
export function bucketSliceEffects(
  movements: MovementLeg[],
  bucketId: string,
  bucketCurrency: string,
): BucketSlices {
  const s: BucketSlices = { firm: new Decimal(0), reserves: {} };
  for (const m of movements) {
    if (m.type === "credit_expense") {
      const marked = m.reserveDelta != null || m.bucketDelta != null;

      if (m.bucketId === bucketId) {
        if (marked) {
          s.firm = s.firm.plus(dec(m.bucketDelta));
          if (m.reserveCurrency) addReserve(s, m.reserveCurrency, dec(m.reserveDelta));
        } else {
          s.firm = s.firm.minus(dec(m.amountTo)); // legado
        }
      }
      if (m.bucketToId === bucketId) {
        if (marked) {
          const rate = dec(m.fxRate);
          const cardCcy = m.currencyTo ?? bucketCurrency;
          const catCcy = m.bucketCurrency ?? cardCcy;
          const firmGiven = dec(m.bucketDelta).abs();
          const resGiven = dec(m.reserveDelta).abs();
          // Regla de oro: llegan los mismos slices que entregó la categoría.
          addSlice(s, bucketCurrency, catCcy, firmGiven);
          if (m.reserveCurrency) addSlice(s, bucketCurrency, m.reserveCurrency, resGiven);
          // Split diff en moneda tarjeta (clamp a 0: residuos de redondeo).
          // Si el rate es 0 y hay conversión real pendiente, se degrada sin diff: inventar rate=1 daría montos 1300× incorrectos.
          const needsConvert = (catCcy !== cardCcy && firmGiven.gt(0)) || (m.reserveCurrency != null && m.reserveCurrency !== cardCcy && resGiven.gt(0));
          if (!(needsConvert && rate.isZero())) {
            const safeRate = needsConvert ? rate : new Decimal(1);
            const givenInCard = fxConvert(firmGiven, catCcy, cardCcy, safeRate)
              .plus(m.reserveCurrency ? fxConvert(resGiven, m.reserveCurrency, cardCcy, safeRate) : new Decimal(0));
            const diff = dec(m.amountTo).minus(givenInCard);
            if (diff.gt(0)) addSlice(s, bucketCurrency, cardCcy, diff);
          }
        } else {
          s.firm = s.firm.plus(dec(m.amountTo)); // legado
        }
      }
      continue;
    }

    if (m.type === "credit_payment") {
      if (m.bucketFromId === bucketId) s.firm = s.firm.minus(dec(m.amountFrom));
      continue;
    }

    // expense / exchange marcado / bucket_transfer / futuro: patas genéricas.
    if (m.bucketId === bucketId) {
      s.firm = s.firm.plus(dec(m.bucketDelta));
      if (m.reserveCurrency) addReserve(s, m.reserveCurrency, dec(m.reserveDelta));
    }
    if (m.bucketToId === bucketId) s.firm = s.firm.plus(dec(m.bucketDelta));
    if (m.bucketFromId === bucketId) s.firm = s.firm.minus(dec(m.bucketDelta));
  }
  return s;
}

/**
 * Combina los efectos de movimientos con las filas de fondeo para obtener firm/reserves.
 * Puro (sin queries). Usado por bucketSlicesFor y bucket.detail.
 */
export function combineSlices(
  bucketCurrency: string,
  periodRows: Array<{ sourceCurrency: string; allocated: { toString(): string } | string | number }>,
  effects: BucketSlices,
): { firm: Decimal; reserves: Record<string, Decimal> } {
  let firm = effects.firm;
  const reserves = { ...effects.reserves };
  for (const p of periodRows) {
    const amt = money(String(p.allocated));
    if (p.sourceCurrency === bucketCurrency) firm = firm.plus(amt);
    else reserves[p.sourceCurrency] = (reserves[p.sourceCurrency] ?? new Decimal(0)).plus(amt);
  }
  return { firm, reserves };
}

// Disponible del sobre = firme (filas firmes + efecto firme) + cada slice de
// reserva (filas de esa moneda + efectos marcados) valuado a la cotización de
// REFERENCIA del usuario. Fallback sin referencia: promedio ponderado de los
// indicativeRate de las filas de esa moneda (comportamiento Fase 1). Cuando
// allocated=0 el avgRate es 0 y el slice se valúa en 0 — este caso es inalcanzable
// en el flujo normal porque el fondeo siempre crea un bucketPeriod antes de generar
// efectos de reserva. La referencia siempre es ARS por USD → fxConvert.
/**
 * @precondition `fxRateUsdArs`, si no es null, debe ser > 0 (garantizado por el
 * CHECK `fx_rate_usd_ars_positive` en DB). `fxConvert` lanza si recibe 0.
 */
export function bucketAvailableFromSlices(
  bucketCurrency: string,
  rows: PeriodRow[],
  effects: BucketSlices,
  fxRateUsdArs: string | null,
): Decimal {
  let total = effects.firm;
  const reserveCcys = new Set<string>([
    ...rows.filter((r) => r.sourceCurrency !== bucketCurrency).map((r) => r.sourceCurrency),
    ...Object.keys(effects.reserves),
  ]);
  for (const r of rows) {
    if (r.sourceCurrency === bucketCurrency) total = total.plus(money(String(r.allocated)));
  }
  for (const ccy of reserveCcys) {
    const ccyRows = rows.filter((r) => r.sourceCurrency === ccy);
    const allocated = ccyRows.reduce((a, r) => a.plus(money(String(r.allocated))), new Decimal(0));
    const slice = allocated.plus(effects.reserves[ccy] ?? new Decimal(0));
    let value: Decimal;
    if (fxRateUsdArs != null) {
      value = fxConvert(slice, ccy, bucketCurrency, money(fxRateUsdArs));
    } else {
      const weighted = ccyRows.reduce(
        (a, r) =>
          a.plus(
            money(String(r.allocated)).times(
              r.indicativeRate == null ? new Decimal(0) : money(String(r.indicativeRate)),
            ),
          ),
        new Decimal(0),
      );
      const avgRate = allocated.isZero() ? new Decimal(0) : weighted.div(allocated);
      value = slice.times(avgRate); // rate por fila ya es "moneda del sobre por unidad de origen"
    }
    total = total.plus(value);
  }
  return total;
}

/** Slices actuales de un bucket desde la DB (filas de fondeo + efectos marcados), en moneda de origen. */
export async function bucketSlicesFor(
  db: PrismaClient,
  bucketId: string,
): Promise<{ currency: string; firm: Decimal; reserves: Record<string, Decimal> }> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true } }),
    db.bucketPeriod.findMany({ where: { bucketId }, select: { allocated: true, sourceCurrency: true } }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const effects = bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency);
  const { firm, reserves } = combineSlices(bucket.currency, periods, effects);
  return { currency: bucket.currency, firm, reserves };
}

// Efecto neto de los movimientos sobre TODOS los sobres, agrupado por la moneda
// del SLICE (firme → moneda del sobre; reserva → reserveCurrency). Alimenta
// toAssignByCurrency: así "Para asignar" descuenta en la moneda verdadera de la
// marca y no se mueve al gastar cross-moneda.
export function bucketEffectsByCurrency(
  movements: MovementLeg[],
  buckets: Array<{ id: string; currency: string }>,
  sliceCache?: Map<string, BucketSlices>,
): Record<string, Decimal> {
  const out: Record<string, Decimal> = {};
  const add = (ccy: string, amt: Decimal) => {
    out[ccy] = (out[ccy] ?? new Decimal(0)).plus(amt);
  };
  for (const b of buckets) {
    const fx = sliceCache?.get(b.id) ?? bucketSliceEffects(movements, b.id, b.currency);
    add(b.currency, fx.firm);
    for (const [ccy, amt] of Object.entries(fx.reserves)) add(ccy, amt);
  }
  return out;
}

export async function accountBalanceFor(
  db: PrismaClient,
  accountId: string,
): Promise<Decimal> {
  const movements = await db.movement.findMany({
    where: { OR: [{ accountFromId: accountId }, { accountToId: accountId }] },
    select: LEG_SELECT,
  });
  return accountBalance(movements.map(toLeg), accountId);
}

export async function bucketBalanceFor(
  db: PrismaClient,
  bucketId: string,
): Promise<Decimal> {
  const movements = await db.movement.findMany({
    where: {
      OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }],
    },
    select: LEG_SELECT,
  });
  return bucketBalance(movements.map(toLeg), bucketId);
}

// Disponible real de un bucket consultando la DB: considera moneda de origen y
// cotización indicativa para reservas cross-moneda. Usado por fund/detail y tests.
export async function bucketAvailableFor(
  db: PrismaClient,
  bucketId: string,
  fxRateUsdArs: string | null = null,
): Promise<Decimal> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true } }),
    db.bucketPeriod.findMany({
      where: { bucketId },
      select: { allocated: true, sourceCurrency: true, indicativeRate: true },
    }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const rows: PeriodRow[] = periods.map((p) => ({
    sourceCurrency: p.sourceCurrency,
    allocated: p.allocated.toString(),
    indicativeRate: p.indicativeRate?.toString() ?? null,
  }));
  return bucketAvailableFromSlices(
    bucket.currency,
    rows,
    bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency),
    fxRateUsdArs,
  );
}
