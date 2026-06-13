import { getOverview } from "@/server/services/overview";
import { protectedProcedure, router } from "../trpc";

export const overviewRouter = router({
  get: protectedProcedure.query(({ ctx }) =>
    getOverview(ctx.db, ctx.session.user.id),
  ),
});
