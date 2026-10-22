import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { money } from "@/lib/money";
import { positiveMoneyString } from "@/lib/validators";
import { bucketSlicesFor } from "./bucket-queries";
import { planSliceConsumption, RateRequiredError } from "./slices";
import { withBudgetLock } from "./budget-lock";

export const recoveryCancellationInput = z.object({
  recoveryId: z.string().uuid(),
  amount: positiveMoneyString.refine((v) => money(v).decimalPlaces() <= 4, "Usá hasta cuatro decimales."),
  reason: z.string().trim().min(1, "Indicá el motivo del acuerdo sin cobro.").max(500),
  clientMutationId: z.string().uuid(),
}).strict();

export async function cancelRecovery(db: PrismaClient, userId: string, raw: z.input<typeof recoveryCancellationInput>) {
  const input = recoveryCancellationInput.parse(raw);
  const amount = money(input.amount);
  const request = { recoveryId: input.recoveryId, amount: amount.toString(), reason: input.reason };
  return withBudgetLock(db, userId, async (tx) => {
    const previous = await tx.movement.findUnique({
      where: { userId_clientMutationId: { userId, clientMutationId: input.clientMutationId } },
    });
    if (previous) {
      if (previous.source !== "recovery_cancellation" || !previous.notes)
        throw new TRPCError({ code: "CONFLICT", message: "La clave ya corresponde a otra operación." });
      const receipt = JSON.parse(previous.notes) as { request: typeof request; result: CancellationResult };
      if (JSON.stringify(receipt.request) !== JSON.stringify(request))
        throw new TRPCError({ code: "CONFLICT", message: "Reutilizá la clave sólo para la misma cancelación." });
      return receipt.result;
    }
    const recovery = await tx.recovery.findFirst({
      where: { id: input.recoveryId, userId, status: "open", movement: { userId } },
      include: { movement: { include: { bucket: true, contactLedgerEntries: true } } },
    });
    if (!recovery) throw new TRPCError({ code: "NOT_FOUND", message: "Recupero pendiente no encontrado." });
    if (amount.gt(recovery.amount))
      throw new TRPCError({ code: "BAD_REQUEST", message: "No podés cancelar más que el saldo pendiente." });
    const original = recovery.movement;
    if (!original.aRecuperar?.gt(0) || !["expense", "credit_expense"].includes(original.type))
      throw new TRPCError({ code: "BAD_REQUEST", message: "El gasto original no es recuperable." });
    if (original.bucket?.archivedAt)
      throw new TRPCError({ code: "BAD_REQUEST", message: "La categoría está archivada; revisala antes de cancelar." });
    if (original.type === "credit_expense" && original.bucket && !(await tx.bucket.findFirst({
      where: { id: original.bucketToId ?? "00000000-0000-0000-0000-000000000000", userId, archivedAt: null },
    }))) throw new TRPCError({ code: "BAD_REQUEST", message: "La reserva de tarjeta no está disponible; requiere revisión." });
    const contacts = [...new Set(original.contactLedgerEntries.map((e) => e.contactId))];
    if (contacts.length > 1)
      throw new TRPCError({ code: "BAD_REQUEST", message: "El gasto tiene varios contactos históricos; requiere revisión antes de cancelar." });
    // A cash expense was already paid. A card loss consumes the category's
    // existing funding exactly like the original personal share, never new cash.
    const credit = original.type === "credit_expense";
    let budget: Pick<Prisma.MovementUncheckedCreateInput, "bucketDelta" | "bucketCoveredDelta" | "reserveDelta" | "reserveCurrency" | "fxRate" | "bucketToId"> = {
      bucketDelta: credit ? "0" : null,
      bucketCoveredDelta: credit ? "0" : null,
    };
    if (original.bucket) {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } });
      let plan;
      try {
        plan = planSliceConsumption({
          bucketCurrency: original.bucket.currency, spendCurrency: recovery.currency,
          amount: amount.toString(), slices: await bucketSlicesFor(tx, original.bucket.id, userId),
          arsPerUsd: user.fxRateUsdArs?.toString() ?? null,
          allowForeignReserveForSameCurrency: credit,
        });
      } catch (error) {
        if (error instanceof RateRequiredError) throw new TRPCError({ code: "BAD_REQUEST", message: "Falta cotización para reconocer el costo en la categoría. No se canceló el recupero." });
        throw error;
      }
      if (credit && !original.bucketToId)
        throw new TRPCError({ code: "BAD_REQUEST", message: "El gasto de tarjeta no tiene reserva vinculada; requiere revisión." });
      budget = {
        bucketDelta: money(plan.firmPart).negated().toString(),
        bucketCoveredDelta: credit ? money(plan.coveredFirmPart).negated().toString() : null,
        reserveDelta: money(plan.reservePart).isZero() ? null : money(plan.reservePart).negated().toString(),
        reserveCurrency: plan.reserveCurrency as "ARS" | "USD" | null,
        fxRate: plan.fxArsPerUsd,
        bucketToId: credit ? original.bucketToId : null,
      };
    }
    const adjustment = await tx.movement.create({ data: {
      userId, occurredAt: new Date(), type: "adjustment", source: "recovery_cancellation",
      parentMovementId: original.id, clientMutationId: input.clientMutationId,
      description: `Cancelación sin cobro: ${input.reason}`,
      amountTo: amount.toString(), currencyTo: recovery.currency,
      bucketId: original.bucketId,
      ...budget,
    } });
    if (contacts[0]) await tx.contactLedgerEntry.create({ data: {
      userId, contactId: contacts[0], currency: recovery.currency,
      amount: amount.negated().toString(), kind: "credit_adjustment",
      sourceMovementId: adjustment.id, description: adjustment.description,
    } });
    const remaining = recovery.amount.minus(amount);
    const closure = { status: "cancelled" as const, settlementKind: "non_monetary", settlementMovementId: adjustment.id, settledAt: new Date() };
    let cancelledRecoveryId = recovery.id;
    if (remaining.isZero()) await tx.recovery.update({ where: { id: recovery.id }, data: closure });
    else {
      await tx.recovery.update({ where: { id: recovery.id }, data: { amount: remaining } });
      cancelledRecoveryId = (await tx.recovery.create({ data: {
        userId, movementId: original.id, currency: recovery.currency, amount, ...closure,
      } })).id;
    }
    const result: CancellationResult = {
      recoveryId: recovery.id, cancelledRecoveryId, adjustmentMovementId: adjustment.id,
      cancelledAmount: amount.toString(), remaining: remaining.toString(), currency: recovery.currency,
      reason: input.reason, status: "cancelled",
    };
    await tx.movement.update({ where: { id: adjustment.id }, data: { notes: JSON.stringify({ request, result }) } });
    return result;
  });
}

type CancellationResult = {
  recoveryId: string; cancelledRecoveryId: string; adjustmentMovementId: string;
  cancelledAmount: string; remaining: string; currency: string; reason: string; status: "cancelled";
};
