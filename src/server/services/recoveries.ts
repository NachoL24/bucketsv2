import { TRPCError } from "@trpc/server";
import type { PrismaClient, RecoveryStatus } from "@prisma/client";
import { money } from "@/lib/money";
import { createMovement } from "./movements";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

export async function listRecoveries(
  db: PrismaClient,
  userId: string,
  status: RecoveryStatus = "open",
) {
  return db.recovery.findMany({
    where: { userId, status },
    include: { movement: { select: { id: true, description: true, sharedWith: true, occurredAt: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function settleRecovery(
  db: PrismaClient,
  userId: string,
  input: { recoveryId: string; amount: string; accountToId: string; description?: string },
) {
  const requested = money(input.amount);
  if (requested.lte(0)) badRequest("El importe a recuperar debe ser mayor a cero.");

  return db.$transaction(async (tx) => {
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

    const movement = await createMovement(tx, userId, {
      type: "income",
      accountToId: account.id,
      amountTo: requested.toString(),
      description: input.description?.trim() || `Recuperación de ${recovery.movement.sharedWith}`,
    });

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
        },
      });
    }

    const remaining = recovery.amount.minus(requested);
    if (remaining.isZero()) {
      await tx.recovery.update({
        where: { id: recovery.id },
        data: { status: "settled", settlementMovementId: movement.id, settledAt: new Date() },
      });
    } else {
      await tx.recovery.update({ where: { id: recovery.id }, data: { amount: remaining } });
      await tx.recovery.create({
        data: {
          userId,
          movementId: recovery.movementId,
          amount: requested,
          currency: recovery.currency,
          status: "settled",
          settlementMovementId: movement.id,
          settledAt: new Date(),
        },
      });
    }
    return { recoveryId: recovery.id, settlementMovementId: movement.id, settledAmount: requested.toString(), remaining: remaining.toString() };
  });
}
