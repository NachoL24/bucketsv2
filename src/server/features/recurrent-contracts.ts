import { z } from "zod";
import { positiveMoneyString } from "@/lib/validators";

export const recurrentRuleIdInput = z.object({ id: z.string().uuid() });
export const recurrentRuleSchedule = z.discriminatedUnion("frequency", [
  z.object({ frequency: z.literal("monthly"), dayOfMonth: z.number().int().min(1).max(31), dayOfWeek: z.never().optional() }),
  z.object({ frequency: z.literal("weekly"), dayOfWeek: z.number().int().min(0).max(6), dayOfMonth: z.never().optional() }),
]);
export const recurrentRuleInput = z.object({
  name: z.string().trim().min(1).max(120),
  amountExpected: positiveMoneyString,
  currency: z.enum(["ARS", "USD"]),
  accountId: z.string().uuid(),
  bucketId: z.string().uuid(),
}).and(recurrentRuleSchedule);
export const recurrentRuleUpdateInput = recurrentRuleInput.and(z.object({ id: z.string().uuid(), active: z.boolean().optional() }));
export const recurrentRuleListInput = z.object({});
export const recurrentRuleReminderListInput = z.object({ status: z.enum(["pending", "confirmed", "skipped"]).optional() });
export const recurrentRuleConfirmReminderInput = recurrentRuleIdInput.extend({ amount: positiveMoneyString.optional() });
export const recoveryListInput = z.object({ status: z.enum(["open", "settled", "cancelled"]).optional() }).optional();
