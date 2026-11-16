import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";
import { dateOnly } from "@/features/movements/filters";
import { amountInput, reasonInput } from "@/features/shared/validation";

export const convertExpenseInput = z.object({
  movementId: z.string().uuid(),
  clientMutationId: z.string().uuid(),
  expectedTotal: amountInput.refine((v) => new Decimal(v).decimalPlaces() <= 2, "Usá centavos exactos."),
  dueDates: z.array(dateOnly).min(2).max(120)
    .refine((dates) => dates.every((date, i) => i === 0 || date > dates[i - 1]), "Las fechas deben ser crecientes."),
  reason: reasonInput,
}).strict();

const bad = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
const conflict = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };

/** Append a dated deferral, never rewrite the purchase, its recoveries or its funding. */
export async function convertExpenseToInstallments(
  db: PrismaClient, userId: string, raw: z.input<typeof convertExpenseInput>,
) {
  const input = convertExpenseInput.parse(raw);
  const request = {
    movementId: input.movementId, expectedTotal: new Decimal(input.expectedTotal).toString(),
    dueDates: input.dueDates, reason: input.reason,
  };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const previous = await tx.installmentSeries.findUnique({
      where: { userId_conversionKey: { userId, conversionKey: input.clientMutationId } },
    });
    if (previous) {
      if (!isDeepStrictEqual(previous.conversionRequest, request))
        return conflict("Reutilizá la clave sólo para reintentar la misma conversión.");
      return { id: previous.id, sourceMovementId: previous.sourceMovementId!, deferralMovementId: previous.deferralMovementId! };
    }
    const purchase = await tx.movement.findFirst({
      where: { id: input.movementId, userId },
      include: { accountTo: true, bucket: true, installment: true, convertedSeries: true, purchaseRefunds: true, recoveries: true, contactLedgerEntries: true },
    });
    if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado." });
    if (purchase.installment || purchase.convertedSeries)
      return conflict("El gasto ya pertenece a una serie de cuotas.");
    if (purchase.purchaseRefunds.length || purchase.recoveries.some((r) => r.status === "cancelled" || r.settlementKind === "non_monetary"))
      return bad("La compra tiene reintegros o recuperos cancelados; requiere revisión antes de convertir.");
    const card = purchase.accountTo;
    if (purchase.type !== "credit_expense" || !card || card.userId !== userId || card.type !== "credit_card" || card.archivedAt ||
        !purchase.bucket || purchase.bucket.userId !== userId || purchase.bucket.archivedAt ||
        !card.paymentBucketId || purchase.bucketToId !== card.paymentBucketId || purchase.bucketId === card.paymentBucketId ||
        purchase.accountFromId || purchase.bucketFromId || purchase.parentMovementId || purchase.reminderId || purchase.recurrentRuleId ||
        purchase.currencyTo !== card.currency || !purchase.amountTo?.gt(0))
      return bad("Sólo se puede convertir un gasto de tarjeta activo, independiente y con categoría válida.");
    // Explicit slice marks are required: legacy unmarked purchases infer funding from gross amount.
    if ((purchase.bucketDelta === null && purchase.reserveDelta === null) || purchase.bucketCoveredDelta === null)
      return bad("El gasto histórico no tiene cobertura explícita; requiere revisión antes de convertir.");
    if (!purchase.amountTo.equals(request.expectedTotal)) return conflict("El importe del gasto cambió; revisá el total esperado.");
    const total = new Decimal(purchase.amountTo.toString());
    const part = total.div(input.dueDates.length).toDecimalPlaces(2, Decimal.ROUND_DOWN);
    if (part.isZero()) return bad("El importe no alcanza para dividirlo en centavos.");
    const amounts = input.dueDates.map((_, i) => i === input.dueDates.length - 1
      ? total.minus(part.times(input.dueDates.length - 1)).toString() : part.toString());
    const deferred = total.minus(part).toString();
    // An account-only leg is deliberately not a refund/payment or another expense.
    // Original purchase + this leg = installment 1; subsequent legs release the deferral.
    const deferral = await tx.movement.create({ data: {
      userId, type: "adjustment", source: "installment_deferral", occurredAt: purchase.occurredAt,
      accountFromId: card.id, currencyFrom: card.currency, amountFrom: deferred,
      description: `Diferimiento a cuotas: ${purchase.description ?? purchase.id}`,
    } });
    const series = await tx.installmentSeries.create({ data: {
      userId, cardId: card.id, bucketId: purchase.bucketId!, currency: card.currency,
      description: purchase.description ?? "Compra convertida a cuotas", total: total.toString(), count: amounts.length,
      sourceMovementId: purchase.id, deferralMovementId: deferral.id,
      conversionKey: input.clientMutationId, conversionRequest: request,
    } });
    await tx.installment.createMany({ data: amounts.map((amount, index) => ({
      seriesId: series.id, userId, number: index + 1, amount, dueDate: new Date(`${input.dueDates[index]}T00:00:00Z`),
      status: index === 0 ? "confirmed" : "planned", movementId: index === 0 ? purchase.id : null,
    })) });
    await tx.installmentEvent.create({ data: {
      seriesId: series.id, kind: "converted", detail: {
        actorUserId: userId, clientMutationId: input.clientMutationId, reason: input.reason,
        sourceMovementId: purchase.id, deferralMovementId: deferral.id,
        original: {
          amount: total.toString(), currency: card.currency, occurredAt: purchase.occurredAt.toISOString(),
          bucketId: purchase.bucketId, bucketToId: purchase.bucketToId,
          bucketDelta: purchase.bucketDelta?.toString() ?? null, bucketCoveredDelta: purchase.bucketCoveredDelta.toString(),
          reserveDelta: purchase.reserveDelta?.toString() ?? null, reserveCurrency: purchase.reserveCurrency,
          fxRate: purchase.fxRate?.toString() ?? null, sharedWith: purchase.sharedWith,
          aRecuperar: purchase.aRecuperar?.toString() ?? null,
        },
        recoveries: purchase.recoveries.map((r) => ({ id: r.id, amount: r.amount.toString(), status: r.status,
          settlementMovementId: r.settlementMovementId, settlementKind: r.settlementKind,
          createdAt: r.createdAt.toISOString(), settledAt: r.settledAt?.toISOString() ?? null })),
        contactLedgerEntryIds: purchase.contactLedgerEntries.map((e) => e.id),
        currentCharge: amounts[0], deferredAmount: deferred,
        schedule: amounts.map((amount, index) => ({ number: index + 1, amount, dueDate: input.dueDates[index] })),
        budgetPolicy: "purchase_already_consumed", reservePolicy: "preserve_for_total_commitment",
      },
    } });
    return { id: series.id, sourceMovementId: purchase.id, deferralMovementId: deferral.id };
  });
}
