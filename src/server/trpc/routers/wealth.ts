import { archiveWealthAsset, createWealthAsset, getWealth, updateWealthAsset, updateWealthAssetInput, wealthAssetInput, wealthIdInput } from "@/server/services/wealth";
import { protectedProcedure, router } from "../trpc";

export const wealthRouter = router({
  get: protectedProcedure.query(({ ctx }) => getWealth(ctx.db, ctx.session.user.id)),
  create: protectedProcedure.input(wealthAssetInput).mutation(({ ctx, input }) =>
    createWealthAsset(ctx.db, ctx.session.user.id, input)),
  update: protectedProcedure.input(updateWealthAssetInput).mutation(({ ctx, input }) =>
    updateWealthAsset(ctx.db, ctx.session.user.id, input.id, input.asset)),
  archive: protectedProcedure.input(wealthIdInput).mutation(({ ctx, input }) =>
    archiveWealthAsset(ctx.db, ctx.session.user.id, input.id)),
});
