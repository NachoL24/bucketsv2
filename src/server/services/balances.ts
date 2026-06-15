import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";

import { money, sum } from "@/lib/money";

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
  bucketId: string | null;
  bucketFromId: string | null;
  bucketToId: string | null;
  bucketDelta: { toString(): string } | string | number | null;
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

// Disponible de un sobre = Σ(allocated × cotización a la moneda del sobre) +
// efecto de los movimientos. Las filas firmes (source = moneda del sobre) usan
// rate 1; las reservas (source ≠ moneda) usan su indicative_rate (estimado).
export function bucketAvailableFromPeriods(
  bucketCurrency: string,
  rows: PeriodRow[],
  movementEffect: Decimal,
): Decimal {
  let alloc = new Decimal(0);
  for (const r of rows) {
    const amount = money(String(r.allocated));
    if (r.sourceCurrency === bucketCurrency) {
      alloc = alloc.plus(amount); // firme, 1:1
    } else {
      const rate = r.indicativeRate == null ? new Decimal(0) : money(String(r.indicativeRate));
      alloc = alloc.plus(amount.times(rate)); // estimado
    }
  }
  return alloc.plus(movementEffect);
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
  bucketId: true,
  bucketFromId: true,
  bucketToId: true,
  bucketDelta: true,
} as const;

export async function accountBalanceFor(
  db: PrismaClient,
  accountId: string,
): Promise<Decimal> {
  const movements = await db.movement.findMany({
    where: { OR: [{ accountFromId: accountId }, { accountToId: accountId }] },
    select: LEG_SELECT,
  });
  return accountBalance(movements, accountId);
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
  return bucketBalance(movements, bucketId);
}

// Disponible real de un bucket consultando la DB: considera moneda de origen y
// cotización indicativa para reservas cross-moneda. Usado por fund/detail y tests.
export async function bucketAvailableFor(
  db: PrismaClient,
  bucketId: string,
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
  return bucketAvailableFromPeriods(bucket.currency, rows, bucketBalance(movements, bucketId));
}
