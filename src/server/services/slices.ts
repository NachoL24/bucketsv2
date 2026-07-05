import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";

import { money, roundMoney, fxConvert } from "@/lib/money";
import { bucketSlicesFor } from "./balances";

export class RateRequiredError extends Error {
  constructor() { super("RATE_REQUIRED"); this.name = "RateRequiredError"; }
}

// Algoritmo de consumo por slices (spec 2026-07-04, decisión 2). Puro: decide
// cuánto sale del firme y cuánto de la reserva; el caller escribe el movimiento.
// NUNCA bloquea por falta de fondos: el descubierto cae al firme (negativo),
// como cualquier gasto grande. Solo falla si necesita cotización y no la tiene.

export interface ConsumptionPlan {
  /** Parte firme, en moneda del sobre, ≥ 0 (se escribe como bucketDelta negativo). */
  firmPart: string;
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
}): ConsumptionPlan {
  const amount = money(args.amount);
  const rate = args.arsPerUsd == null ? null : money(args.arsPerUsd);

  if (args.spendCurrency !== args.bucketCurrency) {
    // Gasto en otra moneda: reserva de esa moneda primero, 1:1 sin cotización.
    const avail = Decimal.max(args.slices.reserves[args.spendCurrency] ?? new Decimal(0), 0);
    const reservePart = Decimal.min(amount, avail);
    const remainder = amount.minus(reservePart);
    if (remainder.isZero()) {
      return { firmPart: "0", reservePart: reservePart.toString(), reserveCurrency: args.spendCurrency, fxArsPerUsd: null };
    }
    if (rate == null) throw new RateRequiredError();
    return {
      firmPart: roundMoney(fxConvert(remainder, args.spendCurrency, args.bucketCurrency, rate)).toString(),
      reservePart: reservePart.toString(),
      reserveCurrency: reservePart.isZero() ? null : args.spendCurrency,
      fxArsPerUsd: rate.toString(),
    };
  }

  // Gasto en la moneda del sobre: firme primero; si no alcanza y hay reserva en
  // otra moneda + cotización de referencia, consume reserva; el resto queda en
  // descubierto sobre el firme.
  const firmAvail = Decimal.max(args.slices.firm, 0);
  let firmPart = Decimal.min(amount, firmAvail);
  let remainder = amount.minus(firmPart);
  let reservePart = new Decimal(0);
  let reserveCurrency: string | null = null;
  let fxUsed: string | null = null;

  if (remainder.gt(0) && rate != null) {
    const otherCcy = args.bucketCurrency === "ARS" ? "USD" : "ARS"; // Solo ARS ↔ USD; fxConvert lanza si llegara un par no soportado.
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
  firmPart = firmPart.plus(remainder); // descubierto → firme negativo
  return {
    firmPart: firmPart.toString(),
    reservePart: reservePart.toString(),
    reserveCurrency,
    fxArsPerUsd: fxUsed,
  };
}

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

// Conversión de un slice del bucket de pago: UN movimiento exchange con marca de
// bucket (spec §4). Derivado: borrar el movimiento restaura el slice. NO muta
// bucket_periods (eso es convertReservation, para reservas de FONDEO no gastadas).
export async function convertPaymentSlice(
  db: PrismaClient,
  userId: string,
  input: {
    bucketId: string;
    sliceCurrency: "ARS" | "USD";
    amount: string;   // en sliceCurrency
    rate: string;     // moneda del sobre por unidad del slice
    fromAccountId: string;
    toAccountId: string;
  },
) {
  const bucket = await db.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } });
  if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  const card = await db.account.findFirst({ where: { userId, paymentBucketId: bucket.id } });
  if (!card) badRequest("Esta conversión es solo para buckets de pago de tarjeta.");
  if (input.sliceCurrency === bucket.currency) badRequest("Ese slice ya está en la moneda del sobre.");

  const slices = await bucketSlicesFor(db, bucket.id);
  const pending = slices.reserves[input.sliceCurrency] ?? new Decimal(0);
  const amount = money(input.amount);
  if (amount.lte(0)) badRequest("El monto debe ser mayor a 0.");
  if (amount.gt(pending)) badRequest("No podés convertir más que el slice pendiente.");

  const [from, to] = await Promise.all([
    db.account.findFirst({ where: { id: input.fromAccountId, userId, archivedAt: null } }),
    db.account.findFirst({ where: { id: input.toAccountId, userId, archivedAt: null } }),
  ]);
  if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  if (from.currency !== input.sliceCurrency) badRequest("La cuenta de origen debe ser de la moneda del slice.");
  if (to.currency !== bucket.currency) badRequest("La cuenta de destino debe ser de la moneda del sobre.");

  const firmGained = roundMoney(amount.times(money(input.rate)));
  // fxRate del movimiento normalizado ARS por USD:
  const arsPerUsd = input.sliceCurrency === "USD" ? money(input.rate) : new Decimal(1).div(money(input.rate));

  return db.movement.create({
    data: {
      userId,
      type: "exchange",
      occurredAt: new Date(),
      accountFromId: from.id,
      accountToId: to.id,
      amountFrom: amount.toString(),
      amountTo: firmGained.toString(),
      currencyFrom: from.currency,
      currencyTo: to.currency,
      fxRate: roundMoney(arsPerUsd).toString(),
      bucketId: bucket.id,
      bucketDelta: firmGained.toString(),          // firme sube
      reserveDelta: amount.neg().toString(),        // slice baja
      reserveCurrency: input.sliceCurrency,
    },
  });
}
