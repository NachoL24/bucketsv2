import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { hashPassword } from "@/server/auth/password";
import { publicProcedure, router } from "../trpc";

export const signupInput = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).optional(),
});

export const userRouter = router({
  signup: publicProcedure
    .input(signupInput)
    .mutation(async ({ ctx, input }) => {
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
});
