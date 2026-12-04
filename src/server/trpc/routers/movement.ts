import { cardPaymentPreviewInput, cardPaymentApplyInput } from "@/lib/card-payment";
import { previewCardPayment, applyCardPayment, reverseCardPayment, cardPaymentExchanges } from "@/server/services/card-payment";
import { createPurchaseRefund, listPurchaseRefunds, purchaseRefundInput, purchaseRefundListInput } from "@/server/services/purchase-refunds";
import { z } from "zod";
import { fxSelectionSchema } from "@/lib/fx-allocation";

import { nonNegativeMoneyString, positiveMoneyString } from "@/lib/validators";
import { createMovement } from "@/server/services/movements";
import { deleteMovement } from "@/server/services/movement-delete";
import { protectedProcedure, router } from "../trpc";

const occurredAt = z.string().datetime().optional();
const description = z.string().optional();
const clientMutationId = z.string().uuid().optional();

// Input discriminado por tipo. Los 5 tipos simples de Hito 1; credit_expense /
// credit_payment entran en el slice de tarjeta.
const coreInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("income"),
    accountToId: z.string().uuid(),
    amountTo: positiveMoneyString,
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("expense"),
    accountFromId: z.string().uuid(),
    amountFrom: positiveMoneyString,
    bucketId: z.string().uuid().optional(),
    bucketAmount: nonNegativeMoneyString.optional(),
    rate: positiveMoneyString.optional(),
    sharedWith: z.string().trim().min(1).optional(),
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("contact_expense"),
    contactId: z.string().uuid(),
    bucketId: z.string().uuid(),
    amount: positiveMoneyString,
    bucketAmount: positiveMoneyString,
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("transfer"),
    accountFromId: z.string().uuid(),
    accountToId: z.string().uuid(),
    amount: positiveMoneyString,
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("exchange"),
    accountFromId: z.string().uuid(),
    accountToId: z.string().uuid(),
    amountFrom: positiveMoneyString,
    amountTo: positiveMoneyString,
    bucketConversions: z.array(z.object({
      bucketFromId: z.string().uuid(),
      bucketToId: z.string().uuid(),
      amountFrom: positiveMoneyString,
      amountTo: positiveMoneyString,
    })).max(50).optional(),
    allocationSelections: z.array(fxSelectionSchema).max(50).optional(),
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("bucket_transfer"),
    bucketFromId: z.string().uuid(),
    bucketToId: z.string().uuid(),
    amount: positiveMoneyString,
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("credit_expense"),
    accountToId: z.string().uuid(), // la tarjeta
    bucketId: z.string().uuid(), // categoría
    amountTo: positiveMoneyString,
    bucketAmount: nonNegativeMoneyString.optional(),
    rate: positiveMoneyString.optional(),
    sharedWith: z.string().trim().min(1).optional(),
    occurredAt,
    description,
    clientMutationId,
  }),
  z.object({
    type: z.literal("credit_payment"),
    accountFromId: z.string().uuid(), // cuenta real
    accountToId: z.string().uuid(), // la tarjeta
    amount: positiveMoneyString,
    occurredAt,
    description,
    clientMutationId,
  }),
]);

export const createInput = coreInput.and(z.object({ ruleMode: z.literal("bypass").optional(), confirmedRuleId: z.string().uuid().optional(), confirmedRuleVersion: z.string().datetime().optional(), origin: z.enum(["web", "mobile", "notification"]).optional() }));

export const movementRouter = router({
  cardPaymentPreview: protectedProcedure.input(cardPaymentPreviewInput).query(({ ctx, input }) => previewCardPayment(ctx.db, ctx.session.user.id, input)),
  cardPaymentApply: protectedProcedure.input(cardPaymentApplyInput).mutation(({ ctx, input }) => applyCardPayment(ctx.db, ctx.session.user.id, input)),
  cardPaymentReverse: protectedProcedure.input(z.object({ movementId: z.string().uuid() })).mutation(({ ctx, input }) => reverseCardPayment(ctx.db, ctx.session.user.id, input)),
  cardPaymentExchanges: protectedProcedure.input(z.object({ cardId: z.string().uuid() })).query(({ ctx, input }) => cardPaymentExchanges(ctx.db, ctx.session.user.id, input)),
  refund: protectedProcedure.input(purchaseRefundInput).mutation(({ ctx, input }) => createPurchaseRefund(ctx.db, ctx.session.user.id, input)),
  refunds: protectedProcedure.input(purchaseRefundListInput).query(({ ctx, input }) => listPurchaseRefunds(ctx.db, ctx.session.user.id, input.purchaseId)),
  create: protectedProcedure
    .input(createInput)
    .mutation(({ ctx, input }) =>
      createMovement(ctx.db, ctx.session.user.id, input),
    ),

  list: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.movement.findMany({
      where: { userId: ctx.session.user.id },
      orderBy: { occurredAt: "desc" },
      take: 50,
    });
    // DTO: montos y fecha como string (sin transformer, Decimal/Date se serializan
    // a string igual; así el tipo del cliente coincide con el runtime).
    return rows.map((m) => ({
      id: m.id,
      type: m.type,
      source: m.source,
      occurredAt: m.occurredAt.toISOString(),
      description: m.description,
      amountFrom: m.amountFrom?.toString() ?? null,
      amountTo: m.amountTo?.toString() ?? null,
      currencyFrom: m.currencyFrom,
      currencyTo: m.currencyTo,
      sharedWith: m.sharedWith,
      aRecuperar: m.aRecuperar?.toString() ?? null,
    }));
  }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => deleteMovement(ctx.db, ctx.session.user.id, input.id)),
});
