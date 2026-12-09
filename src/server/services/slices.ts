import Decimal from "decimal.js";

import { money, roundMoney, fxConvert } from "@/lib/money";

export class RateRequiredError extends Error {
  constructor() { super("RATE_REQUIRED"); this.name = "RateRequiredError"; }
}

// Algoritmo de consumo por slices (spec 2026-07-04, decisión 2). Puro: decide
// cuánto sale del firme y cuánto de la reserva; el caller escribe el movimiento.
// NUNCA bloquea por falta de fondos: el descubierto cae al firme (negativo),
// como cualquier gasto grande. Solo falla si necesita cotización y no la tiene.

export interface ConsumptionPlan {
  /** Parte firme total, en moneda del sobre, ≥ 0 (se escribe como bucketDelta negativo). */
  firmPart: string;
  /** Parte firme efectivamente cubierta por fondos pre-existentes, en moneda del sobre, ≥ 0. */
  coveredFirmPart: string;
  /** Parte de reserva, en reserveCurrency, ≥ 0 (se escribe como reserveDelta negativo). */
  reservePart: string;
  reserveCurrency: string | null;
  /** Cotización usada (ARS por USD), congelada en Movement.fxRate. */
  fxArsPerUsd: string | null;
}

export function planSliceConsumption(args: {
  bucketCurrency: string;
  spendCurrency: string;
  amount: string;
  slices: { firm: Decimal; reserves: Record<string, Decimal> };
  arsPerUsd: string | null;
  /** Tarjeta puede consumir cobertura extranjera; débito/efectivo no. */
  allowForeignReserveForSameCurrency?: boolean;
}): ConsumptionPlan {
  const amount = money(args.amount);
  const rate = args.arsPerUsd == null ? null : money(args.arsPerUsd);

  if (args.spendCurrency !== args.bucketCurrency) {
    // Gasto en otra moneda: reserva de esa moneda primero, 1:1 sin cotización.
    const avail = Decimal.max(args.slices.reserves[args.spendCurrency] ?? new Decimal(0), 0);
    const reservePart = Decimal.min(amount, avail);
    const remainder = amount.minus(reservePart);
    if (remainder.isZero()) {
      return {
        firmPart: "0",
        coveredFirmPart: "0",
        reservePart: reservePart.toString(),
        reserveCurrency: args.spendCurrency,
        fxArsPerUsd: null,
      };
    }
    if (rate == null) throw new RateRequiredError();
    const neededFirm = roundMoney(fxConvert(remainder, args.spendCurrency, args.bucketCurrency, rate));
    const firmAvail = Decimal.max(args.slices.firm, 0);
    const coveredFirmPart = Decimal.min(neededFirm, firmAvail);
    return {
      firmPart: neededFirm.toString(),
      coveredFirmPart: coveredFirmPart.toString(),
      reservePart: reservePart.toString(),
      reserveCurrency: reservePart.isZero() ? null : args.spendCurrency,
      fxArsPerUsd: rate.toString(),
    };
  }

  // Débito/efectivo en la moneda del sobre: nunca gasta una reserva extranjera.
  if (args.allowForeignReserveForSameCurrency === false) {
    const firmAvail = Decimal.max(args.slices.firm, 0);
    const coveredFirmPart = Decimal.min(amount, firmAvail);
    return {
      firmPart: amount.toString(),
      coveredFirmPart: coveredFirmPart.toString(),
      reservePart: "0",
      reserveCurrency: null,
      fxArsPerUsd: null,
    };
  }

  // Tarjeta en la moneda del sobre: firme primero; si no alcanza puede consumir
  // reserva extranjera a cotización de referencia; el resto queda en descubierto.
  const firmAvail = Decimal.max(args.slices.firm, 0);
  const coveredFirmPart = Decimal.min(amount, firmAvail);
  let remainder = amount.minus(coveredFirmPart);
  let reservePart = new Decimal(0);
  let reserveCurrency: string | null = null;
  let fxUsed: string | null = null;

  if (remainder.gt(0) && rate != null) {
    const otherCcy = args.bucketCurrency === "ARS" ? "USD" : "ARS";
    const resAvail = Decimal.max(args.slices.reserves[otherCcy] ?? new Decimal(0), 0);
    const resValueInBucket = fxConvert(resAvail, otherCcy, args.bucketCurrency, rate);
    const covered = Decimal.min(remainder, resValueInBucket);
    if (covered.gt(0)) {
      reservePart = roundMoney(fxConvert(covered, args.bucketCurrency, otherCcy, rate));
      reserveCurrency = otherCcy;
      fxUsed = rate.toString();
      remainder = remainder.minus(covered);
    }
  }
  const firmPart = coveredFirmPart.plus(remainder);
  return {
    firmPart: firmPart.toString(),
    coveredFirmPart: coveredFirmPart.toString(),
    reservePart: reservePart.toString(),
    reserveCurrency,
    fxArsPerUsd: fxUsed,
  };
}


/** Consume dedicated installment funds first, then ordinary category funds.
 * Only the dedicated portion is newly allocated to the category on posting. */
export function planInstallmentConsumption(
  args: Parameters<typeof planSliceConsumption>[0],
  earmark: { sourceCurrency: string; amount: string },
): { plan: ConsumptionPlan; consumed: string } {
  const amount = money(args.amount);
  const rate = money(args.arsPerUsd ?? "0");
  const cross = earmark.sourceCurrency !== args.spendCurrency;
  if (cross && !rate.gt(0)) throw new RateRequiredError();
  const needed = roundMoney(fxConvert(amount, args.spendCurrency, earmark.sourceCurrency, rate));
  const consumed = Decimal.min(needed, money(earmark.amount));
  const remainder = consumed.gt(0) && consumed.eq(needed)
    ? money(0)
    : Decimal.max(0, amount.minus(fxConvert(consumed, earmark.sourceCurrency, args.spendCurrency, rate)));
  const ordinary = remainder.isZero()
    ? { firmPart: "0", coveredFirmPart: "0", reservePart: "0", reserveCurrency: null, fxArsPerUsd: null }
    : planSliceConsumption({ ...args, amount: remainder.toString() });
  const isFirm = earmark.sourceCurrency === args.bucketCurrency;
  const firm = isFirm ? consumed : money(0);
  const reserve = isFirm ? money(0) : consumed;
  return {
    consumed: consumed.toString(),
    plan: {
      firmPart: money(ordinary.firmPart).plus(firm).toString(),
      coveredFirmPart: money(ordinary.coveredFirmPart).plus(firm).toString(),
      reservePart: money(ordinary.reservePart).plus(reserve).toString(),
      // With two currencies both plans can only use the same foreign slice.
      reserveCurrency: reserve.gt(0) ? earmark.sourceCurrency : ordinary.reserveCurrency,
      fxArsPerUsd: ordinary.fxArsPerUsd ?? (cross && consumed.gt(0) ? rate.toString() : null),
    },
  };
}
