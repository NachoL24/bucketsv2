import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { computeNextRun } from "@/lib/dates";
import { confirmReminder, skipReminder } from "@/server/services/recurrent-rules";
import {
  recurrentRuleConfirmReminderInput,
  recurrentRuleIdInput,
  recurrentRuleInput as ruleInput,
  recurrentRuleReminderListInput,
  recurrentRuleUpdateInput,
} from "@/server/features/recurrent-contracts";
import { protectedProcedure, router } from "../trpc";

function nextRun(input: z.infer<typeof ruleInput>, timezone: string) {
  return computeNextRun(input.frequency === "monthly" ? { frequency: "monthly", dayOfMonth: input.dayOfMonth } : { frequency: "weekly", dayOfWeek: input.dayOfWeek }, new Date(), timezone);
}

async function validateLinks(db: Parameters<typeof confirmReminder>[0], userId: string, input: z.infer<typeof ruleInput>) {
  const [account, bucket] = await Promise.all([
    db.account.findFirst({ where: { id: input.accountId, userId, archivedAt: null } }),
    db.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } }),
  ]);
  if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
  if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
  if (account.currency !== input.currency || bucket.currency !== input.currency) throw new TRPCError({ code: "BAD_REQUEST", message: "Cuenta, bucket y regla deben tener la misma moneda." });
}

export const recurrentRuleRouter = router({
  list: protectedProcedure.query(({ ctx }) => ctx.db.recurrentRule.findMany({ where: { userId: ctx.session.user.id }, orderBy: { nextRunAt: "asc" } })),
  listReminders: protectedProcedure.input(recurrentRuleReminderListInput).query(({ ctx, input }) => ctx.db.reminder.findMany({ where: { userId: ctx.session.user.id, ...(input.status ? { status: input.status } : {}) }, orderBy: { scheduledFor: "asc" } })),
  create: protectedProcedure.input(ruleInput).mutation(async ({ ctx, input }) => {
    await validateLinks(ctx.db, ctx.session.user.id, input);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { timezone: true } });
    return ctx.db.recurrentRule.create({ data: { ...input, dayOfMonth: input.frequency === "monthly" ? input.dayOfMonth : null, dayOfWeek: input.frequency === "weekly" ? input.dayOfWeek : null, userId: ctx.session.user.id, nextRunAt: nextRun(input, user.timezone) } });
  }),
  update: protectedProcedure.input(recurrentRuleUpdateInput).mutation(async ({ ctx, input }) => {
    const current = await ctx.db.recurrentRule.findFirst({ where: { id: input.id, userId: ctx.session.user.id } });
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
    await validateLinks(ctx.db, ctx.session.user.id, input);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { timezone: true } });
    return ctx.db.recurrentRule.update({ where: { id: input.id }, data: { ...input, dayOfMonth: input.frequency === "monthly" ? input.dayOfMonth : null, dayOfWeek: input.frequency === "weekly" ? input.dayOfWeek : null, nextRunAt: nextRun(input, user.timezone) } });
  }),
  archive: protectedProcedure.input(recurrentRuleIdInput).mutation(async ({ ctx, input }) => {
    const changed = await ctx.db.recurrentRule.updateMany({ where: { id: input.id, userId: ctx.session.user.id }, data: { active: false } });
    if (!changed.count) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
    return { id: input.id };
  }),
  confirmReminder: protectedProcedure.input(recurrentRuleConfirmReminderInput).mutation(({ ctx, input }) => confirmReminder(ctx.db, ctx.session.user.id, input.id, input.amount)),
  skipReminder: protectedProcedure.input(recurrentRuleIdInput).mutation(({ ctx, input }) => skipReminder(ctx.db, ctx.session.user.id, input.id)),
});
