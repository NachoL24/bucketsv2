import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { money } from "@/lib/money";
import { bucketPaymentReleasePreviewInput, bucketPaymentReleaseInput } from "@/server/features/bucket-contracts";
import { withBudgetLock } from "./budget-lock";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { convertedCommitmentFor } from "./installment-commitments";
import { paymentReserveCoverage } from "./payment-reserve-coverage";

export const PAYMENT_RESERVE_RELEASE = "payment_reserve_release";
type Target = { bucketId: string; sourceCurrency: "ARS" | "USD" };

async function prepare(tx: Prisma.TransactionClient, userId: string, input: Target) {
  // Archive paths predate the common budget lock. Lock their rows as well, in
  // account -> bucket order, then recheck active ownership inside this transaction.
  await tx.$queryRaw`SELECT id FROM accounts WHERE user_id = ${userId}::uuid AND payment_bucket_id = ${input.bucketId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM buckets WHERE user_id = ${userId}::uuid AND id = ${input.bucketId}::uuid FOR UPDATE`;
  const card = await tx.account.findFirst({ where: {
    userId, paymentBucketId: input.bucketId, type: "credit_card", archivedAt: null,
  }, include: { paymentBucket: true } });
  if (!card?.paymentBucket || card.paymentBucket.userId !== userId || card.paymentBucket.archivedAt) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Reserva de tarjeta activa no encontrada." });
  }
  if (card.currency !== card.paymentBucket.currency || input.sourceCurrency === card.currency) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Elegí una reserva en otra moneda que la tarjeta." });
  }
  const [slices, debt, user] = await Promise.all([
    bucketSlicesFor(tx, input.bucketId, userId),
    accountBalanceFor(tx, card.id, userId),
    tx.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } }),
  ]);
  const future = await convertedCommitmentFor(tx, userId, card.id);
  const state = {
    coverageDebt: debt.plus(future).toString(), futureCommitment: future.toString(),
    bucketId: input.bucketId, cardId: card.id,
    ...paymentReserveCoverage({
      currency: card.currency, sourceCurrency: input.sourceCurrency,
      debt: debt.plus(future).toString(), firm: slices.firm.toString(),
      reserved: (slices.reserves[input.sourceCurrency] ?? money("0")).toString(),
      fxRateUsdArs: user.fxRateUsdArs?.toString() ?? null,
    }),
    debt: debt.toString(),
  };
  const previewToken = createHash("sha256").update(JSON.stringify({ version: 1, userId, ...state })).digest("hex");
  return { ...state, previewToken };
}

export type PaymentReleasePreview = Awaited<ReturnType<typeof prepare>>;
export interface PaymentReleaseResult {
  movementId: string;
  releasedAmount: string;
  sourceCurrency: "ARS" | "USD";
  clientMutationId: string;
  before: PaymentReleasePreview;
  after: PaymentReleasePreview;
}

export async function previewPaymentRelease(db: PrismaClient, userId: string, raw: unknown) {
  const input = bucketPaymentReleasePreviewInput.parse(raw);
  return withBudgetLock(db, userId, tx => prepare(tx, userId, input));
}

/** One immutable, retryable budget entry. No cash, exchange or payment legs. */
export async function releasePaymentReserve(db: PrismaClient, userId: string, raw: unknown): Promise<PaymentReleaseResult> {
  const input = bucketPaymentReleaseInput.parse(raw);
  const request = { bucketId: input.bucketId, sourceCurrency: input.sourceCurrency,
    amount: money(input.amount).toString(), previewToken: input.previewToken };
  return withBudgetLock(db, userId, async tx => {
    const previous = await tx.movement.findUnique({ where: {
      userId_clientMutationId: { userId, clientMutationId: input.clientMutationId },
    } });
    if (previous) {
      let receipt;
      try { receipt = previous.source === PAYMENT_RESERVE_RELEASE && previous.notes ? JSON.parse(previous.notes) : null; }
      catch { receipt = null; }
      if (receipt?.version !== 1 || !receipt.result || JSON.stringify(receipt.request) !== JSON.stringify(request)) {
        throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento corresponde a otro ajuste." });
      }
      return receipt.result as PaymentReleaseResult;
    }
    const before = await prepare(tx, userId, input);
    if (before.previewToken !== input.previewToken) {
      throw new TRPCError({ code: "CONFLICT", message: "La deuda, reserva o cotización cambió. Revisá una nueva vista previa." });
    }
    if (money(request.amount).gt(before.maxRelease)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: before.status === "missing_fx"
        ? "Falta una cotización válida para calcular el excedente estimado."
        : `Podés liberar hasta ${before.maxRelease} ${input.sourceCurrency} según la vista previa.` });
    }
    const movement = await tx.movement.create({ data: {
      userId, clientMutationId: input.clientMutationId, type: "bucket_transfer",
      source: PAYMENT_RESERVE_RELEASE, occurredAt: new Date(), bucketId: input.bucketId,
      bucketDelta: "0", reserveDelta: money(request.amount).neg().toString(),
      reserveCurrency: input.sourceCurrency,
      description: before.usesEstimate ? "Liberación de excedente estimado de reserva de pago" : "Liberación de reserva de pago",
    } });
    const result: PaymentReleaseResult = {
      movementId: movement.id, releasedAmount: request.amount, sourceCurrency: input.sourceCurrency,
      clientMutationId: input.clientMutationId, before, after: await prepare(tx, userId, input),
    };
    // Same audit/receipt pattern as payment-method corrections. Immutable through
    // deleteMovement; the source is explicitly not a classification-rule audit.
    await tx.movement.update({ where: { id: movement.id }, data: {
      notes: JSON.stringify({ version: 1, request, result }),
    } });
    return result;
  });
}
