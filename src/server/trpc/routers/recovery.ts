import { cancelRecovery, recoveryCancellationInput } from "@/server/services/recovery-cancellation";
import { recoveryListInput } from "@/server/features/recurrent-contracts";
import { listRecoveries, recoverySettlementInput, settleRecovery } from "@/server/services/recoveries";
import { protectedProcedure, router } from "../trpc";

export const recoveryRouter = router({
  cancel: protectedProcedure.input(recoveryCancellationInput).mutation(({ ctx, input }) => cancelRecovery(ctx.db, ctx.session.user.id, input)),
  list: protectedProcedure
    .input(recoveryListInput)
    .query(({ ctx, input }) => listRecoveries(ctx.db, ctx.session.user.id, input?.status ?? "open")),
  settle: protectedProcedure
    .input(recoverySettlementInput)
    .mutation(({ ctx, input }) => settleRecovery(ctx.db, ctx.session.user.id, input)),
});
