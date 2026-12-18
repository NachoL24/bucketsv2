import { z } from "zod";
import { getDashboardOverview } from "@/server/services/dashboard-overview";
import { confirmBudgetResetInput, confirmBudgetResetNow, quoteBudgetResetNow } from "@/server/services/budget-reset-now-confirmation";
import { budgetMonthCloseInput, confirmBudgetMonthCloseInput, confirmBudgetMonthClose, previewBudgetMonthCloseCandidate } from "@/server/services/budget-month-close-candidate";
import { budgetCloseCutoffInput, budgetCloseCutoffQueryInput, getBudgetCloseCutoff } from "@/server/services/budget-close-cutoff";
import { listReimbursementConfirmations, listReimbursementConfirmationsInput, saveReimbursementConfirmation, saveReimbursementConfirmationInput } from "@/server/services/reimbursement-confirmations";
import { getBudgetClosePreview } from "@/server/mcp/budget-close-preview";
import { budgetClosePreviewInput, budgetCloseProtectionInput, saveBudgetCloseDraftInput } from "@/server/features/budget-close-contracts";
import { getBudgetCloseDraft, saveBudgetCloseDraft } from "@/server/services/budget-close-draft";
import { budgetReimbursementProjectionInput, previewBudgetReimbursements } from "@/server/mcp/budget-reimbursement-projection";
import { getSpendableBudget, spendableBudgetInput } from "@/server/mcp/spendable-budget";
import { getOverview } from "@/server/services/overview";
import { agreedContactOffsetInput } from "@/server/features/contact-offset-contract";
import { cancelContactBudgetOffsetInput, confirmContactBudgetOffsetInput } from "@/server/features/saved-contact-budget-offset-contract";
import { cancelContactBudgetOffset, confirmContactBudgetOffset, listContactBudgetOffsets, previewContactBudgetOffset } from "@/server/services/saved-contact-budget-offset";
import { protectedProcedure, router } from "../trpc";

export const overviewRouter = router({
  quoteBudgetResetNow: protectedProcedure.input(budgetCloseProtectionInput).mutation(({ ctx, input }) =>
    quoteBudgetResetNow(ctx.db, ctx.session.user.id, input),
  ),
  confirmBudgetResetNow: protectedProcedure.input(confirmBudgetResetInput).mutation(({ ctx, input }) =>
    confirmBudgetResetNow(ctx.db, ctx.session.user.id, input),
  ),
  previewContactBudgetOffset: protectedProcedure.input(agreedContactOffsetInput).query(({ ctx, input }) =>
    previewContactBudgetOffset(ctx.db, ctx.session.user.id, input),
  ),
  listContactBudgetOffsets: protectedProcedure.query(({ ctx }) =>
    listContactBudgetOffsets(ctx.db, ctx.session.user.id),
  ),
  confirmContactBudgetOffset: protectedProcedure.input(confirmContactBudgetOffsetInput).mutation(({ ctx, input }) =>
    confirmContactBudgetOffset(ctx.db, ctx.session.user.id, input.agreement, input.previewToken),
  ),
  cancelContactBudgetOffset: protectedProcedure.input(cancelContactBudgetOffsetInput).mutation(({ ctx, input }) =>
    cancelContactBudgetOffset(ctx.db, ctx.session.user.id, input.agreementId),
  ),
  previewBudgetMonthCloseCandidate: protectedProcedure.input(budgetMonthCloseInput).mutation(({ ctx, input }) =>
    previewBudgetMonthCloseCandidate(ctx.db, ctx.session.user.id, input),
  ),
  confirmBudgetMonthClose: protectedProcedure.input(confirmBudgetMonthCloseInput).mutation(({ ctx, input }) =>
    confirmBudgetMonthClose(ctx.db, ctx.session.user.id, input),
  ),
  // POST keeps statement balances out of URL parameters; the service only reads.
  compareHistoricalAccountBalances: protectedProcedure.input(budgetCloseCutoffInput).mutation(({ ctx, input }) =>
    getBudgetCloseCutoff(ctx.db, ctx.session.user.id, input)),
  previewHistoricalEnvelopeOpening: protectedProcedure.input(budgetCloseCutoffInput).mutation(({ ctx, input }) =>
    getBudgetCloseCutoff(ctx.db, ctx.session.user.id, input),
  ),
  getBudgetCloseCutoff: protectedProcedure.input(budgetCloseCutoffQueryInput).query(({ ctx, input }) =>
    getBudgetCloseCutoff(ctx.db, ctx.session.user.id, input),
  ),
  getBudgetCloseDraft: protectedProcedure.query(({ ctx }) =>
    getBudgetCloseDraft(ctx.db, ctx.session.user.id),
  ),
  saveBudgetCloseDraft: protectedProcedure.input(saveBudgetCloseDraftInput).mutation(({ ctx, input }) =>
    saveBudgetCloseDraft(ctx.db, ctx.session.user.id, input),
  ),
  listReimbursementConfirmations: protectedProcedure.input(listReimbursementConfirmationsInput).query(({ ctx }) =>
    listReimbursementConfirmations(ctx.db, ctx.session.user.id),
  ),
  saveReimbursementConfirmation: protectedProcedure.input(saveReimbursementConfirmationInput).mutation(({ ctx, input }) =>
    saveReimbursementConfirmation(ctx.db, ctx.session.user.id, input),
  ),
  getSpendableBudget: protectedProcedure.input(spendableBudgetInput).query(({ ctx, input }) =>
    getSpendableBudget(ctx.db, ctx.session.user.id, input),
  ),
  previewBudgetReimbursements: protectedProcedure.input(budgetReimbursementProjectionInput).query(({ ctx, input }) =>
    previewBudgetReimbursements(ctx.db, ctx.session.user.id, input),
  ),
  previewBudgetClose: protectedProcedure.input(budgetClosePreviewInput).query(({ ctx, input }) =>
    getBudgetClosePreview(ctx.db, ctx.session.user.id, input),
  ),
  get: protectedProcedure.input(z.object({ dashboard: z.literal(true) }).optional()).query(({ ctx, input }) =>
    input?.dashboard ? getDashboardOverview(ctx.db, ctx.session.user.id) : getOverview(ctx.db, ctx.session.user.id),
  ),
});
