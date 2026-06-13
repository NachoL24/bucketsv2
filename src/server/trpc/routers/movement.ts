import { z } from "zod";

import { positiveMoneyString } from "@/lib/validators";
import { createMovement } from "@/server/services/movements";
import { protectedProcedure, router } from "../trpc";

const occurredAt = z.string().datetime().optional();
const description = z.string().optional();

// Input discriminado por tipo. Los 5 tipos simples de Hito 1; credit_expense /
// credit_payment entran en el slice de tarjeta.
const createInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("income"),
    accountToId: z.string().uuid(),
    amountTo: positiveMoneyString,
    bucketId: z.string().uuid().optional(),
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("expense"),
    accountFromId: z.string().uuid(),
    amountFrom: positiveMoneyString,
    bucketId: z.string().uuid().optional(),
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("transfer"),
    accountFromId: z.string().uuid(),
    accountToId: z.string().uuid(),
    amount: positiveMoneyString,
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("exchange"),
    accountFromId: z.string().uuid(),
    accountToId: z.string().uuid(),
    amountFrom: positiveMoneyString,
    amountTo: positiveMoneyString,
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("bucket_transfer"),
    bucketFromId: z.string().uuid(),
    bucketToId: z.string().uuid(),
    amount: positiveMoneyString,
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("credit_expense"),
    accountToId: z.string().uuid(), // la tarjeta
    bucketId: z.string().uuid(), // categoría
    amountTo: positiveMoneyString,
    occurredAt,
    description,
  }),
  z.object({
    type: z.literal("credit_payment"),
    accountFromId: z.string().uuid(), // cuenta real
    accountToId: z.string().uuid(), // la tarjeta
    amount: positiveMoneyString,
    occurredAt,
    description,
  }),
]);

export const movementRouter = router({
  create: protectedProcedure
    .input(createInput)
    .mutation(({ ctx, input }) =>
      createMovement(ctx.db, ctx.session.user.id, input),
    ),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.movement.findMany({
      where: { userId: ctx.session.user.id },
      orderBy: { occurredAt: "desc" },
    });
  }),
});
