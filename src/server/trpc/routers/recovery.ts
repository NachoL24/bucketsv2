import { z } from "zod";
import { positiveMoneyString } from "@/lib/validators";
import { listRecoveries, settleRecovery } from "@/server/services/recoveries";
import { protectedProcedure, router } from "../trpc";

export const recoveryRouter = router({
  list: protectedProcedure
    .input(z.object({ status: z.enum(["open", "settled"]).optional() }).optional())
    .query(({ ctx, input }) => listRecoveries(ctx.db, ctx.session.user.id, input?.status ?? "open")),
  settle: protectedProcedure
    .input(z.object({ recoveryId: z.string().uuid(), amount: positiveMoneyString, accountToId: z.string().uuid(), description: z.string().trim().max(500).optional() }))
    .mutation(({ ctx, input }) => settleRecovery(ctx.db, ctx.session.user.id, input)),
});
