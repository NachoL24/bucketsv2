import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../trpc";

// Path genérico de creación: bank/wallet/cash. La tarjeta de crédito tiene su
// propio flujo (autocrea + vincula su bucket reserve de pago) — slice de tarjeta.
const createInput = z.object({
  name: z.string().min(1),
  type: z.enum(["bank", "wallet", "cash"]),
  currency: z.enum(["ARS", "USD"]),
  groupKey: z.string().min(1).optional(),
});

export const accountRouter = router({
  create: protectedProcedure
    .input(createInput)
    .mutation(async ({ ctx, input }) => {
      return ctx.db.account.create({
        data: {
          userId: ctx.session.user.id,
          name: input.name,
          type: input.type,
          currency: input.currency,
          groupKey: input.groupKey,
        },
      });
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.account.findMany({
      where: { userId: ctx.session.user.id, archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }),

  update: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      // updateMany scopea el write por userId: si count=0, no es del usuario (o no existe).
      const res = await ctx.db.account.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { name: input.name },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      return ctx.db.account.findUniqueOrThrow({ where: { id: input.id } });
    }),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.account.updateMany({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
      }
      return { id: input.id };
    }),
});
