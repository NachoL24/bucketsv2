import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { hashPassword } from "@/server/auth/password";
import { registrationEnabled } from "@/server/auth/registration";
import { positiveMoneyString } from "@/lib/validators";
import { protectedProcedure, publicProcedure, router } from "../trpc";

export const signupInput = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).optional(),
});

export const userRouter = router({
  signup: publicProcedure
    .input(signupInput)
    .mutation(async ({ ctx, input }) => {
      if (!registrationEnabled()) {
        throw new TRPCError({ code: "FORBIDDEN", message: "El registro está cerrado." });
      }

      const existing = await ctx.db.user.findUnique({
        where: { email: input.email },
      });
      if (existing) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "El email ya está registrado.",
        });
      }

      const passwordHash = await hashPassword(input.password);
      const user = await ctx.db.user.create({
        data: {
          email: input.email,
          passwordHash,
          displayName: input.displayName,
        },
      });

      // Nunca devolvemos el hash al cliente.
      return { id: user.id, email: user.email };
    }),

  // Cotización de referencia (pesos por dólar): valúa estimados y pre-carga forms.
  setFxRate: protectedProcedure
    .input(z.object({ rate: positiveMoneyString }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.user.update({
        where: { id: ctx.session.user.id },
        data: { fxRateUsdArs: input.rate },
      });
      return { ok: true };
    }),
});
