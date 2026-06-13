import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { positiveMoneyString } from "@/lib/validators";
import { protectedProcedure, router } from "../trpc";

const currency = z.enum(["ARS", "USD"]);

// Input discriminado por tipo: monthly EXIGE presupuesto; goal tiene target
// OPCIONAL (sin target = fondo abierto); reserve no lleva campos extra.
const createInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("monthly"),
    name: z.string().min(1),
    currency,
    monthlyBudget: positiveMoneyString,
    rollover: z.enum(["rollover", "reset"]).default("rollover"),
    icon: z.string().optional(),
    color: z.string().optional(),
  }),
  z.object({
    type: z.literal("goal"),
    name: z.string().min(1),
    currency,
    goalTarget: positiveMoneyString.optional(),
    goalDeadline: z.string().date().optional(),
    icon: z.string().optional(),
    color: z.string().optional(),
  }),
  z.object({
    type: z.literal("reserve"),
    name: z.string().min(1),
    currency,
    icon: z.string().optional(),
    color: z.string().optional(),
  }),
]);

export const bucketRouter = router({
  create: protectedProcedure
    .input(createInput)
    .mutation(async ({ ctx, input }) => {
      const base = {
        userId: ctx.session.user.id,
        name: input.name,
        type: input.type,
        currency: input.currency,
        icon: input.icon,
        color: input.color,
      };

      if (input.type === "monthly") {
        return ctx.db.bucket.create({
          data: {
            ...base,
            monthlyBudget: input.monthlyBudget,
            rollover: input.rollover,
          },
        });
      }
      if (input.type === "goal") {
        return ctx.db.bucket.create({
          data: {
            ...base,
            goalTarget: input.goalTarget,
            goalDeadline: input.goalDeadline
              ? new Date(input.goalDeadline)
              : null,
          },
        });
      }
      return ctx.db.bucket.create({ data: base }); // reserve
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.bucket.findMany({
      where: { userId: ctx.session.user.id, archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }),

  update: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { name: input.name },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return ctx.db.bucket.findUniqueOrThrow({ where: { id: input.id } });
    }),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      // Un bucket reserve de pago se archiva CON su tarjeta, no suelto (R6-B).
      const card = await ctx.db.account.findFirst({
        where: { userId: ctx.session.user.id, paymentBucketId: input.id },
      });
      if (card) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.",
        });
      }
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return { id: input.id };
    }),
});
