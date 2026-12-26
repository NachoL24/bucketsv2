import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import { CARD_PAYMENT, CARD_PAYMENT_REVERSAL, CARD_PAYMENT_FX_LINK } from "@/lib/card-payment";
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";
import { PAYMENT_CORRECTION, PAYMENT_RECOVERY_FUNDING } from "./payment-method-correction";
import { bucketPeriodKey } from "./buckets";
import { assertNotNoncashReconciled } from "./noncash-reconciliation";
import { PAYMENT_RESERVE_RELEASE } from "./payment-reserve-release";

/** Registered receipts and their funding are immutable until a compensating reversal exists. */
export async function deleteMovement(db: PrismaClient, userId: string, id: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const movement = await tx.movement.findFirst({
      where: { id, userId },
      select: { type: true, occurredAt: true, purchaseRefunds: { select: { id: true } }, ruleAudits: { select: { id: true } }, installment: { select: { id: true } }, source: true, settledRecoveries: { select: { id: true } }, contactLedgerEntries: { select: { id: true }, take: 1 }, recoveries: { where: { status: { in: ["settled", "cancelled"] } }, select: { id: true } } },
    });
    if (movement && ["installment_deferral", "installment_posting"].includes(movement.source))
      throw new TRPCError({ code: "BAD_REQUEST", message: "El diferimiento y sus cuotas se conservan para auditoría; requieren una reversión contable." });
    if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Movimiento no encontrado." });
    if ([CARD_PAYMENT, CARD_PAYMENT_REVERSAL, CARD_PAYMENT_FX_LINK].includes(movement.source)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "El pago y sus ajustes se conservan para auditoría. Usá Revertir pago." });
    }
    if (movement.source === NONCASH_RECONCILIATION) {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const month = bucketPeriodKey(movement.occurredAt, user.timezone).slice(0, 7);
      const where = { userId_month: { userId, month } };
      const [close, reset] = await Promise.all([
        tx.budgetMonthClose.findUnique({ where, select: { month: true } }),
        tx.budgetReset.findUnique({ where, select: { cutoff: true } }),
      ]);
      if (month !== bucketPeriodKey(new Date(), user.timezone).slice(0, 7) ||
        close || (reset && movement.occurredAt <= reset.cutoff))
        throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede quitar una conciliación después de cerrar o reiniciar ese mes." });
      await tx.movement.delete({ where: { id } });
      return { id };
    }
    await assertNotNoncashReconciled(tx, userId, id);
    if (movement.source === PAYMENT_RESERVE_RELEASE) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "La liberación de reserva se conserva para auditoría y no puede borrarse." });
    }
    if ([PAYMENT_CORRECTION, PAYMENT_RECOVERY_FUNDING].includes(movement.source) || await tx.movement.findFirst({ where: { userId, parentMovementId: id, source: PAYMENT_CORRECTION } })) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "La corrección de medio de pago y su gasto se conservan para auditoría." });
    }
    if (["fx_allocation", "fx_allocation_reversal"].includes(movement.source) || await tx.fxAllocation.findFirst({ where: { userId, exchangeId: id } })) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "El cambio tiene conversiones auditadas. Revertí las asignaciones desde el cambio; no se elimina su historial." });
    }
    if (movement.type === "purchase_refund" || movement.purchaseRefunds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "La devolución y su compra se conservan para auditoría; no pueden borrarse." });
    if (movement.ruleAudits.length) throw new TRPCError({ code: "BAD_REQUEST", message: "El gasto tiene auditoría de reglas; usá Corregir clasificación desde el historial." });
    if (movement.installment) throw new TRPCError({ code: "BAD_REQUEST", message: "La cuota registrada se conserva para auditoría; cancelar proyecciones no elimina cargos existentes." });
    if (["contact_settlement", "contact_reversal"].includes(movement.source)) throw new TRPCError({ code: "BAD_REQUEST", message: "La liquidación se revierte desde la cuenta corriente, conservando su auditoría." });
    if (["recovery", "recovery_cancellation"].includes(movement.source) || movement.settledRecoveries.length || movement.recoveries.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede borrar un cobro de recupero, su reserva ni el gasto ya cobrado o cancelado." });
    }
    if (movement.contactLedgerEntries.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "El movimiento está vinculado a una cuenta corriente y se conserva para auditoría. Si el importe a recuperar es incorrecto, cancelá el recupero pendiente sin cobro." });
    }
    await tx.movement.delete({ where: { id } });
    return { id };
  });
}
