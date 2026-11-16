import { convertedCommitmentFor } from "./installment-commitments";
import { withBudgetLock } from "./budget-lock";
import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";

import { money, roundMoney } from "@/lib/money";
import { bucketSlicesFor, accountBalanceFor } from "./bucket-queries";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

// Conversión de un slice del bucket de pago: UN movimiento exchange con marca de
// bucket (spec §4). Derivado: borrar el movimiento restaura el slice. NO muta
// bucket_periods (eso es convertReservation, para reservas de FONDEO no gastadas).
async function convertPaymentSliceCore(
  db: Prisma.TransactionClient,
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

  const slices = await bucketSlicesFor(db, bucket.id, userId);
  const pending = slices.reserves[input.sliceCurrency] ?? new Decimal(0);
  const amount = money(input.amount);
  if (amount.lte(0)) badRequest("El monto debe ser mayor a 0.");
  if (money(input.rate).lte(0)) badRequest("La cotización debe ser mayor a 0.");
  if (amount.gt(pending)) badRequest(`No podés convertir más que el slice pendiente (${pending.toString()} ${input.sliceCurrency}).`);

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

/** Deuda actual de la tarjeta dueña del bucket de pago + firme + moneda del bucket. */
async function paymentBucketState(db: Prisma.TransactionClient, userId: string, bucketId: string) {
  const card = await db.account.findFirst({ where: { userId, paymentBucketId: bucketId } });
  if (!card) badRequest("Esta operación es solo para buckets de pago de tarjeta.");
  const [{ firm, currency }, debt] = await Promise.all([
    bucketSlicesFor(db, bucketId, userId),
    accountBalanceFor(db, card.id, userId),
  ]);
  return { firm, debt: debt.plus(await convertedCommitmentFor(db, userId, card.id)), currency };
}

// Sacar excedente (spec §4): movimiento de UNA pata de bucket — el firme baja y
// "Para asignar" sube por derivación. Solo lo que sobra: tope firme − deuda.
async function paymentWithdrawExcessCore(
  db: Prisma.TransactionClient,
  userId: string,
  input: { bucketId: string; amount: string },
) {
  if (money(input.amount).lte(0)) badRequest("El monto debe ser mayor a 0.");
  const { firm, debt } = await paymentBucketState(db, userId, input.bucketId);
  // A card credit is not cash: never release more than the actual firm slice.
  const excess = firm.minus(Decimal.max(debt, 0));
  if (excess.lte(0)) badRequest("No hay excedente: el firme no supera la deuda.");
  if (money(input.amount).gt(excess)) {
    badRequest("No podés sacar más que el excedente (firme − deuda).");
  }
  return db.movement.create({
    data: {
      userId,
      type: "bucket_transfer",
      occurredAt: new Date(),
      bucketFromId: input.bucketId,
      bucketDelta: money(input.amount).toString(),
      description: "Excedente de reserva de pago",
    },
  });
}

// Libera una reserva extranjera que ya no hace falta para una deuda de tarjeta
// cubierta en la moneda firme. No toca cuentas: la pata negativa del slice hace
// que el importe vuelva a Para asignar en su moneda de origen por derivación.
async function paymentReleaseForeignSliceCore(
  db: Prisma.TransactionClient,
  userId: string,
  input: { bucketId: string; sourceCurrency: "ARS" | "USD"; amount: string },
) {
  if (money(input.amount).lte(0)) badRequest("El monto debe ser mayor a 0.");
  const { firm, debt, currency } = await paymentBucketState(db, userId, input.bucketId);
  if (input.sourceCurrency === currency) {
    badRequest("Usá 'Sacar excedente' para liberar fondos en la moneda de la tarjeta.");
  }
  if (firm.lt(Decimal.max(debt, 0))) {
    badRequest("Primero cubrí el faltante en la moneda de la tarjeta antes de liberar una reserva extranjera.");
  }
  const slices = await bucketSlicesFor(db, input.bucketId, userId);
  const available = slices.reserves[input.sourceCurrency] ?? new Decimal(0);
  const amount = money(input.amount);
  if (amount.gt(available)) {
    badRequest(`No podés liberar más que la reserva disponible (${available.toString()} ${input.sourceCurrency}).`);
  }
  return db.movement.create({
    data: {
      userId,
      type: "bucket_transfer",
      occurredAt: new Date(),
      bucketId: input.bucketId,
      bucketDelta: "0",
      reserveDelta: amount.neg().toString(),
      reserveCurrency: input.sourceCurrency,
      description: "Liberación de reserva extranjera de pago",
    },
  });
}

// Cubrir faltante (spec §4): bucket_transfer hacia el bucket de pago (excepción
// sancionada al blindaje), desde otro sobre o desde Para asignar (sin origen).
// Tope: deuda − firme. La moneda es la del bucket de pago (firme).
async function paymentCoverCore(
  db: Prisma.TransactionClient,
  userId: string,
  input: { bucketId: string; amount: string; fromBucketId?: string },
) {
  if (money(input.amount).lte(0)) badRequest("El monto debe ser mayor a 0.");
  const { firm, debt, currency } = await paymentBucketState(db, userId, input.bucketId);
  const shortfall = debt.minus(firm);
  if (shortfall.lte(0)) badRequest("No hay faltante: el firme ya cubre la deuda.");
  if (money(input.amount).gt(shortfall)) {
    badRequest("No podés cubrir más que el faltante (deuda − firme).");
  }
  let fromBucketId: string | null = null;
  if (input.fromBucketId) {
    const from = await db.bucket.findFirst({
      where: { id: input.fromBucketId, userId, archivedAt: null },
    });
    if (!from) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket de origen no encontrado." });
    if (from.currency !== currency) badRequest("Cubrir faltante es en la moneda del bucket de pago.");
    const fromCard = await db.account.findFirst({ where: { userId, paymentBucketId: from.id } });
    if (fromCard) badRequest("No podés cubrir desde la reserva de pago de otra tarjeta.");
    fromBucketId = from.id;
  }
  return db.movement.create({
    data: {
      userId,
      type: "bucket_transfer",
      occurredAt: new Date(),
      bucketFromId: fromBucketId,
      bucketToId: input.bucketId,
      bucketDelta: money(input.amount).toString(),
      description: "Cobertura de faltante de reserva de pago",
    },
  });
}

export async function convertPaymentSlice(db: PrismaClient, userId: string, input: Parameters<typeof convertPaymentSliceCore>[2]) {
  return withBudgetLock(db, userId, tx => convertPaymentSliceCore(tx, userId, input));
}

export async function paymentWithdrawExcess(db: PrismaClient, userId: string, input: Parameters<typeof paymentWithdrawExcessCore>[2]) {
  return withBudgetLock(db, userId, tx => paymentWithdrawExcessCore(tx, userId, input));
}

export async function paymentReleaseForeignSlice(db: PrismaClient, userId: string, input: Parameters<typeof paymentReleaseForeignSliceCore>[2]) {
  return withBudgetLock(db, userId, tx => paymentReleaseForeignSliceCore(tx, userId, input));
}

export async function paymentCover(db: PrismaClient, userId: string, input: Parameters<typeof paymentCoverCore>[2]) {
  return withBudgetLock(db, userId, tx => paymentCoverCore(tx, userId, input));
}
