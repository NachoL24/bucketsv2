import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";

/** Registered receipts and their funding are immutable until a compensating reversal exists. */
export async function deleteMovement(db: PrismaClient, userId: string, id: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const movement = await tx.movement.findFirst({
      where: { id, userId },
      select: { type: true, purchaseRefunds: { select: { id: true } }, ruleAudits: { select: { id: true } }, installment: { select: { id: true } }, source: true, settledRecoveries: { select: { id: true } }, recoveries: { where: { status: "settled" }, select: { id: true } } },
    });
    if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Movimiento no encontrado." });
    if (movement.type === "purchase_refund" || movement.purchaseRefunds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "La devolución y su compra se conservan para auditoría; no pueden borrarse." });
    if (movement.ruleAudits.length) throw new TRPCError({ code: "BAD_REQUEST", message: "El gasto tiene auditoría de reglas; usá Corregir clasificación desde el historial." });
    if (movement.installment) throw new TRPCError({ code: "BAD_REQUEST", message: "La cuota registrada se conserva para auditoría; cancelar proyecciones no elimina cargos existentes." });
    if (["contact_settlement", "contact_reversal"].includes(movement.source)) throw new TRPCError({ code: "BAD_REQUEST", message: "La liquidación se revierte desde la cuenta corriente, conservando su auditoría." });
    if (movement.source === "recovery" || movement.settledRecoveries.length || movement.recoveries.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede borrar un cobro de recupero, su reserva ni el gasto ya cobrado." });
    }
    await tx.movement.delete({ where: { id } });
    return { id };
  });
}
