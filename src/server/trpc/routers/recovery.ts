import { z } from "zod";
import { listRecoveries, recoverySettlementInput, settleRecovery } from "@/server/services/recoveries";
import { protectedProcedure, router } from "../trpc";

export const recoveryRouter = router({
  list: protectedProcedure
    .input(z.object({ status: z.enum(["open", "settled"]).optional() }).optional())
    .query(({ ctx, input }) => listRecoveries(ctx.db, ctx.session.user.id, input?.status ?? "open")),
  settle: protectedProcedure
    .input(recoverySettlementInput)
    .mutation(({ ctx, input }) => settleRecovery(ctx.db, ctx.session.user.id, input)),
});
