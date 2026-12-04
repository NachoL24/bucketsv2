import { budgetClosePreviewInput, getBudgetClosePreview } from "@/server/mcp/budget-close-preview";
import { getOverview } from "@/server/services/overview";
import { protectedProcedure, router } from "../trpc";

export const overviewRouter = router({
  previewBudgetClose: protectedProcedure.input(budgetClosePreviewInput).query(({ ctx, input }) =>
    getBudgetClosePreview(ctx.db, ctx.session.user.id, input),
  ),
  get: protectedProcedure.query(({ ctx }) =>
    getOverview(ctx.db, ctx.session.user.id),
  ),
});
