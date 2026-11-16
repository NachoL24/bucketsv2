import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { convertedCommitmentFor } from "./installment-commitments";
import { z } from "zod";
import type { PrismaClient, Prisma, RecoveryStatus } from "@prisma/client";
import { money } from "@/lib/money";
import { positiveMoneyString } from "@/lib/validators";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { bucketAvailableFromSlices } from "./balances";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

export async function listRecoveries(
  db: PrismaClient,
  userId: string,
  status: RecoveryStatus = "open",
) {
  return db.recovery.findMany({
    where: { userId, status, movement: { is: { userId } } },
    include: { settlementMovement: { select: { description: true } }, movement: { select: { id: true, description: true, sharedWith: true, occurredAt: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function settleRecovery(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
  input: z.infer<typeof recoverySettlementInput>,
  options?: { contactSettlementId: string },
) {
  input = recoverySettlementInput.parse(input);
  const requested = money(input.amount);
  if (requested.lte(0)) badRequest("El importe a recuperar debe ser mayor a cero.");

  const run = async (tx: Prisma.TransactionClient) => {
    // Serialize collections across this user's recoveries, including retry keys
    // and recoveries sharing a card. Read the latest balances after taking the lock.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const request = { recoveryId: input.recoveryId, amount: requested.toString(), accountToId: input.accountToId, description: input.description?.trim() ?? null };
    const previous = await tx.movement.findUnique({
      where: { userId_clientMutationId: { userId, clientMutationId: input.clientMutationId } },
    });
    if (previous) {
      if (previous.source !== "recovery" || !previous.notes) {
        throw new TRPCError({ code: "CONFLICT", message: "La clave de cobro ya fue usada por otra operación." });
      }
      const receipt = JSON.parse(previous.notes) as { request: typeof request; result: RecoverySettlementResult };
      if (JSON.stringify(receipt.request) !== JSON.stringify(request)) {
        throw new TRPCError({ code: "CONFLICT", message: "Reutilizá la clave sólo para reintentar el mismo cobro." });
      }
      return receipt.result;
    }
    const recovery = await tx.recovery.findFirst({
      where: { id: input.recoveryId, userId, status: "open" },
      include: { movement: true },
    });
    if (!recovery) throw new TRPCError({ code: "NOT_FOUND", message: "Recuperación pendiente no encontrada." });
    if (!recovery.movement.sharedWith || !recovery.movement.aRecuperar) {
      badRequest("El movimiento original no es un gasto compartido recuperable.");
    }
    if (requested.gt(recovery.amount)) badRequest("No podés recuperar más que el saldo pendiente.");

    const account = await tx.account.findFirst({ where: { id: input.accountToId, userId, archivedAt: null } });
    if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta de ingreso no encontrada." });
    if (account.type === "credit_card") badRequest("La recuperación debe ingresar a una cuenta real.");
    if (account.currency !== recovery.currency) badRequest("La cuenta de ingreso debe usar la misma moneda del gasto.");

    let reserved = money("0");
    let paymentBucketId: string | null = null;
    let allocationReason: RecoverySettlementResult["allocationReason"] = "cash_expense";
    if (recovery.movement.type === "credit_expense") {
      const card = await tx.account.findFirst({
        where: { id: recovery.movement.accountToId!, userId, archivedAt: null, type: "credit_card" },
      });
      const bucket = card?.paymentBucketId ? await tx.bucket.findFirst({
        where: { id: card.paymentBucketId, userId, archivedAt: null, currency: recovery.currency },
      }) : null;
      allocationReason = "card_unavailable";
      if (card && bucket) {
        paymentBucketId = bucket.id;
        const debt = (await accountBalanceFor(tx, card.id, userId))
          .plus(await convertedCommitmentFor(tx, userId, card.id));
        allocationReason = "card_paid";
        if (debt.gt(0)) {
          const slices = await bucketSlicesFor(tx, bucket.id, userId);
          const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } });
          const fxRef = user.fxRateUsdArs?.toString() ?? null;
          if (fxRef === null && Object.values(slices.reserves).some((value) => !value.isZero())) {
            allocationReason = "missing_fx";
          } else {
            const coverage = bucketAvailableFromSlices(bucket.currency, [], slices, fxRef);
            // Round down to DB precision so valuation dust cannot over-reserve.
            reserved = Decimal.min(requested, Decimal.max(debt.minus(coverage), 0))
              .toDecimalPlaces(4, Decimal.ROUND_DOWN);
            allocationReason = reserved.gt(0) ? "reserved" : "already_covered";
          }
        }
      }
    }
    const movement = await tx.movement.create({
      data: {
        userId, type: "income", source: "recovery", occurredAt: new Date(),
        accountToId: account.id, amountTo: requested.toString(), currencyTo: account.currency,
        clientMutationId: input.clientMutationId,
        description: input.description?.trim() || `Recuperación de ${recovery.movement.sharedWith}`,
      },
    });
    const allocation = reserved.gt(0) ? await tx.movement.create({
      data: {
        userId, type: "bucket_transfer", source: "recovery", occurredAt: movement.occurredAt,
        parentMovementId: movement.id, bucketToId: paymentBucketId,
        bucketDelta: reserved.toString(), description: "Reserva de cobro para pago de tarjeta",
      },
    }) : null;

    const originalLedgerEntry = await tx.contactLedgerEntry.findFirst({
      where: { userId, sourceMovementId: recovery.movementId },
      select: { contactId: true, currency: true },
    });
    if (originalLedgerEntry) {
      await tx.contactLedgerEntry.create({
        data: {
          userId,
          contactId: originalLedgerEntry.contactId,
          currency: originalLedgerEntry.currency,
          amount: requested.negated().toString(),
          description: input.description?.trim() || `Cobro de ${recovery.movement.sharedWith}`,
          sourceMovementId: movement.id,
          kind: "receipt", settlementId: options?.contactSettlementId,
        },
      });
    }

    const remaining = recovery.amount.minus(requested);
    if (remaining.isZero()) {
      await tx.recovery.update({
        where: { id: recovery.id },
        data: { status: "settled", settlementKind: "cash", settlementMovementId: movement.id, settledAt: new Date() },
      });
    } else {
      await tx.recovery.update({ where: { id: recovery.id }, data: { amount: remaining } });
      await tx.recovery.create({
        data: {
          userId,
          movementId: recovery.movementId,
          amount: requested,
          currency: recovery.currency,
          status: "settled", settlementKind: "cash",
          settlementMovementId: movement.id,
          settledAt: new Date(),
        },
      });
    }
    const result: RecoverySettlementResult = {
      recoveryId: recovery.id, settlementMovementId: movement.id, settledAmount: requested.toString(),
      remaining: remaining.toString(), currency: recovery.currency, paymentBucketId,
      fundingMovementId: allocation?.id ?? null, reservedAmount: reserved.toString(),
      unallocatedAmount: requested.minus(reserved).toString(), allocationReason,
    };
    await tx.movement.update({ where: { id: movement.id }, data: { notes: JSON.stringify({ request, result }) } });
    return result;
  };
  return typeof (db as PrismaClient).$transaction === "function" ? (db as PrismaClient).$transaction(run) : run(db as Prisma.TransactionClient);
}

export const recoverySettlementInput = z.object({
  recoveryId: z.string().uuid(),
  amount: positiveMoneyString.refine((value) => money(value).decimalPlaces() <= 4, "Usá hasta cuatro decimales."),
  accountToId: z.string().uuid(),
  description: z.string().trim().max(500).optional(),
  clientMutationId: z.string().uuid(),
});

type RecoverySettlementResult = {
  recoveryId: string; settlementMovementId: string; settledAmount: string; remaining: string;
  currency: string; paymentBucketId: string | null; fundingMovementId: string | null;
  reservedAmount: string; unallocatedAmount: string;
  allocationReason: "cash_expense" | "card_unavailable" | "card_paid" | "missing_fx" | "reserved" | "already_covered";
};
