import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import Decimal from "decimal.js";

import { money, fxConvert, roundMoney } from "@/lib/money";
import type { ContactBudgetPosition } from "./contact-wealth";

// Cálculo de balances DERIVADOS de los movimientos (§2.2). No se almacenan.
// Para V1 (un solo usuario dogfooding) reducimos en TS; si se vuelve caro,
// materializamos una vista en V1.1 (spec §2.2).

// Pata mínima que necesitan los reducers. Los montos llegan como Prisma.Decimal
// (objeto con toString), string o number — los normalizamos con money(String(v)).
export interface MovementLeg {
  type: string;
  source?: string;
  accountFromId: string | null;
  accountToId: string | null;
  amountFrom: { toString(): string } | string | number | null;
  amountTo: { toString(): string } | string | number | null;
  currencyTo: string | null;
  bucketId: string | null;
  bucketFromId: string | null;
  bucketToId: string | null;
  bucketDelta: { toString(): string } | string | number | null;
  /** Cobertura firme pre-fondeada de credit_expense; null en movimientos históricos. */
  bucketCoveredDelta?: { toString(): string } | string | number | null;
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

// Fila de un período de fondeo. El allocated viene en la moneda de origen
// (sourceCurrency). El indicative_rate es la cotización a la moneda del sobre
// (unidades del sobre por unidad de origen). Si source == moneda del sobre,
// la fila es "firme" y se toma 1:1 sin importar el rate.
export interface PeriodRow {
  sourceCurrency: string;
  allocated: { toString(): string } | string | number;
  indicativeRate: { toString(): string } | string | number | null;
}

// "Para asignar" por moneda = saldo real no tarjeta − asignaciones en moneda de
// origen − efectos de presupuesto ya liquidados en efectivo. Una compra con
// tarjeta queda excluida: genera deuda/faltante pero jamás consume liquidez libre.
export function toAssignByCurrency(
  realByCurrency: Array<{ currency: string; balance: { toString(): string } | string | number }>,
  sourcedAllocations: Array<{ sourceCurrency: string; allocated: { toString(): string } | string | number }>,
  settledEffects: Array<{ currency: string; effect: { toString(): string } | string | number }> = [],
): Array<{ currency: string; amount: string }> {
  return realByCurrency.map(({ currency, balance }) => {
    const assigned = sourcedAllocations
      .filter((a) => a.sourceCurrency === currency)
      .reduce((acc, a) => acc.plus(money(String(a.allocated))), new Decimal(0));
    const settled = settledEffects
      .filter((e) => e.currency === currency)
      .reduce((acc, e) => acc.plus(money(String(e.effect))), new Decimal(0));
    return { currency, amount: money(String(balance)).minus(assigned).minus(settled).toString() };
  });
}

/**
 * Reconciliación auditable por moneda. Las asignaciones y los efectos se
 * conservan en su moneda de origen; no convierte ni compensa entre monedas.
 *
 * `reportedToAssign` es el valor publicado por el overview. La diferencia
 * resultante verifica que no se haya perdido dinero entre el reducer y el DTO.
 * No hay epsilon: solo se admite el redondeo monetario centralizado.
 */
export function reconcileByCurrency(
  realByCurrency: Array<{ currency: string; balance: { toString(): string } | string | number }>,
  sourcedAllocations: Array<{ sourceCurrency: string; allocated: { toString(): string } | string | number }>,
  bucketEffects: Array<{ currency: string; effect: { toString(): string } | string | number }>,
  reportedToAssign: Array<{ currency: string; amount: { toString(): string } | string | number }>,
): Array<{
  currency: string;
  realBalance: string;
  allocations: string;
  effects: string;
  toAssign: string;
  unexplainedDifference: string;
  isReconciled: boolean;
}> {
  return realByCurrency.map(({ currency, balance }) => {
    const allocations = sourcedAllocations
      .filter((allocation) => allocation.sourceCurrency === currency)
      .reduce((acc, allocation) => acc.plus(money(String(allocation.allocated))), new Decimal(0));
    const effects = bucketEffects
      .filter((effect) => effect.currency === currency)
      .reduce((acc, effect) => acc.plus(money(String(effect.effect))), new Decimal(0));
    const realBalance = money(String(balance));
    const toAssign = realBalance.minus(allocations).minus(effects);
    const reported = reportedToAssign.find((row) => row.currency === currency);
    const unexplainedDifference = roundMoney(toAssign.minus(reported ? money(String(reported.amount)) : new Decimal(0)));

    return {
      currency,
      realBalance: realBalance.toString(),
      allocations: allocations.toString(),
      effects: effects.toString(),
      toAssign: toAssign.toString(),
      unexplainedDifference: unexplainedDifference.toString(),
      isReconciled: unexplainedDifference.isZero(),
    };
  });
}

export const LEG_SELECT = {
  type: true,
  source: true,
  accountFromId: true,
  accountToId: true,
  amountFrom: true,
  amountTo: true,
  currencyTo: true,
  bucketId: true,
  bucketFromId: true,
  bucketToId: true,
  bucketDelta: true,
  bucketCoveredDelta: true,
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
// - credit_expense: el bucket de pago (bucketToId) recibe únicamente los slices
//   pre-fondeados que entregó la categoría; el descubierto queda como faltante.
//   Legado (sin marca): amountTo a ambos, como siempre.
// - credit_payment: firme del bucket de pago baja por amountFrom (sin cambios).
// - bucket_transfer / expense legado: bucketDelta firme (sin cambios).
// Precondición: bucketId ≠ bucketToId en credit_expense (la categoría nunca es el bucket de pago; lo garantiza assertNotPaymentBucket).
// A stored zero is intent, not missing data. New zero-share expenses can
// have no firm or FX debit, but their coverage marker is explicitly zero.
export function hasCategorySliceBreakdown(
  movement: Partial<Pick<MovementLeg, "bucketDelta" | "bucketCoveredDelta" | "reserveDelta">>,
): boolean {
  return movement.bucketDelta != null || movement.bucketCoveredDelta != null || movement.reserveDelta != null;
}

export function isCreditBudgetEffect(m: MovementLeg): boolean {
  return m.type === "credit_expense" || (m.source === "recovery_cancellation" && m.bucketCoveredDelta != null);
}

export function bucketSliceEffects(
  movements: MovementLeg[],
  bucketId: string,
  bucketCurrency: string,
): BucketSlices {
  const s: BucketSlices = { firm: new Decimal(0), reserves: {} };
  for (const m of movements) {
    // Reporting attribution is not a native-currency reserve or spendable slice.
    if (m.source === NONCASH_RECONCILIATION) continue;
    if (isCreditBudgetEffect(m)) {
      const marked = hasCategorySliceBreakdown(m);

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
          const cardCcy = m.currencyTo ?? bucketCurrency;
          const catCcy = m.bucketCurrency ?? cardCcy;
          const firmGiven = m.bucketCoveredDelta == null
            ? dec(m.bucketDelta).abs() // legado: toda la parte firme era cobertura
            : dec(m.bucketCoveredDelta).abs();
          const resGiven = dec(m.reserveDelta).abs();
          // Regla de oro: llegan los mismos slices que entregó la categoría.
          addSlice(s, bucketCurrency, catCcy, firmGiven);
          if (m.reserveCurrency) addSlice(s, bucketCurrency, m.reserveCurrency, resGiven);
          // La parte no cubierta permanece como descubierto en la categoría: jamás
          // se transforma en cobertura ficticia del pago de tarjeta.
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

    if (m.type === "bucket_exchange") {
      if (m.bucketFromId === bucketId) addSlice(s, bucketCurrency, m.reserveCurrency ?? bucketCurrency, dec(m.amountFrom).neg());
      if (m.bucketToId === bucketId) addSlice(s, bucketCurrency, m.currencyTo ?? bucketCurrency, dec(m.amountTo));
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

// Efecto neto de los movimientos sobre TODOS los sobres, agrupado por la moneda
// del SLICE (firme → moneda del sobre; reserva → reserveCurrency). Alimenta
// la reconciliación auditable por separado sin alterar "Para asignar".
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

export interface AccountForNetWorth {
  type: string;
  currency: string;
  balance: { toString(): string } | string | number;
}

export interface NetWorthCurrencyRow {
  currency: string;
  amount: string;
}

export interface NetWorthResult {
  assetsByCurrency: NetWorthCurrencyRow[];
  cardDebtByCurrency: NetWorthCurrencyRow[];
  contactCreditByCurrency: NetWorthCurrencyRow[];
  contactDebtByCurrency: NetWorthCurrencyRow[];
  legacyRecoveryByCurrency: NetWorthCurrencyRow[];
  contactBudgetByPerson?: ContactBudgetPosition[];
  netWorthByCurrency: NetWorthCurrencyRow[];
  netWorthArs: string | null;
  netWorthUsd: string | null;
}

export interface NetWorthContactPositions {
  contactCreditByCurrency: NetWorthCurrencyRow[];
  contactDebtByCurrency: NetWorthCurrencyRow[];
  legacyRecoveryByCurrency: NetWorthCurrencyRow[];
  contactBudgetByPerson?: ContactBudgetPosition[];
}

const SUPPORTED_CURRENCIES = ["ARS", "USD"] as const;

/**
 * Calcula el patrimonio neto segregado por moneda (activos no tarjeta y deuda de tarjetas)
 * y los equivalentes totales convertidos a ARS y USD con la cotización de referencia.
 */
export function calculateNetWorth(
  accounts: AccountForNetWorth[],
  fxRateUsdArs: { toString(): string } | string | number | null | undefined,
  positions?: Partial<NetWorthContactPositions>,
): NetWorthResult {
  const assetsByCurrency: NetWorthCurrencyRow[] = [];
  const cardDebtByCurrency: NetWorthCurrencyRow[] = [];
  const contactCreditByCurrency: NetWorthCurrencyRow[] = [];
  const contactDebtByCurrency: NetWorthCurrencyRow[] = [];
  const legacyRecoveryByCurrency: NetWorthCurrencyRow[] = [];
  const netWorthByCurrency: NetWorthCurrencyRow[] = [];

  const netByCcy: Record<string, Decimal> = {};

  for (const ccy of SUPPORTED_CURRENCIES) {
    const assets = accounts
      .filter((a) => a.type !== "credit_card" && a.currency === ccy)
      .reduce((acc, a) => acc.plus(money(String(a.balance))), new Decimal(0));

    const cardDebt = accounts
      .filter((a) => a.type === "credit_card" && a.currency === ccy)
      .reduce((acc, a) => acc.plus(money(String(a.balance))), new Decimal(0));

    const getPosition = (rows: NetWorthCurrencyRow[] | undefined) =>
      new Decimal(rows?.find((row) => row.currency === ccy)?.amount ?? "0");
    const contactCredit = getPosition(positions?.contactCreditByCurrency);
    const contactDebt = getPosition(positions?.contactDebtByCurrency);
    const legacyRecovery = getPosition(positions?.legacyRecoveryByCurrency);

    const net = assets.plus(contactCredit).plus(legacyRecovery).minus(cardDebt).minus(contactDebt);
    netByCcy[ccy] = net;

    assetsByCurrency.push({
      currency: ccy,
      amount: roundMoney(assets).toString(),
    });
    cardDebtByCurrency.push({
      currency: ccy,
      amount: roundMoney(cardDebt).toString(),
    });
    contactCreditByCurrency.push({ currency: ccy, amount: roundMoney(contactCredit).toString() });
    contactDebtByCurrency.push({ currency: ccy, amount: roundMoney(contactDebt).toString() });
    legacyRecoveryByCurrency.push({ currency: ccy, amount: roundMoney(legacyRecovery).toString() });
    netWorthByCurrency.push({
      currency: ccy,
      amount: roundMoney(net).toString(),
    });
  }

  let netWorthArs: string | null = null;
  let netWorthUsd: string | null = null;

  if (fxRateUsdArs !== null && fxRateUsdArs !== undefined && String(fxRateUsdArs).trim() !== "") {
    let rate: Decimal;
    try {
      rate = new Decimal(String(fxRateUsdArs));
    } catch {
      rate = new Decimal(NaN);
    }
    if (rate.isFinite() && rate.gt(0)) {
      const arsNet = netByCcy.ARS ?? new Decimal(0);
      const usdNet = netByCcy.USD ?? new Decimal(0);

      const totalArs = arsNet.plus(fxConvert(usdNet, "USD", "ARS", rate));
      const totalUsd = usdNet.plus(fxConvert(arsNet, "ARS", "USD", rate));

      netWorthArs = roundMoney(totalArs).toString();
      netWorthUsd = roundMoney(totalUsd).toString();
    }
  }

  return {
    assetsByCurrency,
    cardDebtByCurrency,
    contactCreditByCurrency,
    contactDebtByCurrency,
    legacyRecoveryByCurrency,
    ...(positions?.contactBudgetByPerson === undefined ? {} : { contactBudgetByPerson: positions.contactBudgetByPerson }),
    netWorthByCurrency,
    netWorthArs,
    netWorthUsd,
  };
}
