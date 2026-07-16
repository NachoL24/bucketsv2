import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { positiveMoneyString } from "@/lib/validators";
import { computeNextRun } from "@/lib/dates";
import { confirmReminder, skipReminder } from "@/server/services/recurrent-rules";
import { protectedProcedure, router } from "../trpc";

const schedule = z.discriminatedUnion("frequency", [
  z.object({ frequency: z.literal("monthly"), dayOfMonth: z.number().int().min(1).max(31), dayOfWeek: z.never().optional() }),
  z.object({ frequency: z.literal("weekly"), dayOfWeek: z.number().int().min(0).max(6), dayOfMonth: z.never().optional() }),
]);
const ruleInput = z.object({ name: z.string().trim().min(1).max(120), amountExpected: positiveMoneyString, currency: z.enum(["ARS", "USD"]), accountId: z.string().uuid(), bucketId: z.string().uuid() }).and(schedule);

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
  listReminders: protectedProcedure.input(z.object({ status: z.enum(["pending", "confirmed", "skipped"]).optional() })).query(({ ctx, input }) => ctx.db.reminder.findMany({ where: { userId: ctx.session.user.id, ...(input.status ? { status: input.status } : {}) }, orderBy: { scheduledFor: "asc" } })),
  create: protectedProcedure.input(ruleInput).mutation(async ({ ctx, input }) => {
    await validateLinks(ctx.db, ctx.session.user.id, input);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { timezone: true } });
    return ctx.db.recurrentRule.create({ data: { ...input, dayOfMonth: input.frequency === "monthly" ? input.dayOfMonth : null, dayOfWeek: input.frequency === "weekly" ? input.dayOfWeek : null, userId: ctx.session.user.id, nextRunAt: nextRun(input, user.timezone) } });
  }),
  update: protectedProcedure.input(ruleInput.and(z.object({ id: z.string().uuid(), active: z.boolean().optional() }))).mutation(async ({ ctx, input }) => {
    const current = await ctx.db.recurrentRule.findFirst({ where: { id: input.id, userId: ctx.session.user.id } });
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
    await validateLinks(ctx.db, ctx.session.user.id, input);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { timezone: true } });
    return ctx.db.recurrentRule.update({ where: { id: input.id }, data: { ...input, dayOfMonth: input.frequency === "monthly" ? input.dayOfMonth : null, dayOfWeek: input.frequency === "weekly" ? input.dayOfWeek : null, nextRunAt: nextRun(input, user.timezone) } });
  }),
  archive: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const changed = await ctx.db.recurrentRule.updateMany({ where: { id: input.id, userId: ctx.session.user.id }, data: { active: false } });
    if (!changed.count) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
    return { id: input.id };
  }),
  confirmReminder: protectedProcedure.input(z.object({ id: z.string().uuid(), amount: positiveMoneyString.optional() })).mutation(({ ctx, input }) => confirmReminder(ctx.db, ctx.session.user.id, input.id, input.amount)),
  skipReminder: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(({ ctx, input }) => skipReminder(ctx.db, ctx.session.user.id, input.id)),
});
