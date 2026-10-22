import { cancelRecovery, recoveryCancellationInput } from "@/server/services/recovery-cancellation";
import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { computeNextRun } from "@/lib/dates";
import { confirmReminder, skipReminder } from "@/server/services/recurrent-rules";
import { listRecoveries, recoverySettlementInput, settleRecovery } from "@/server/services/recoveries";
import {
  recurrentRuleConfirmReminderInput,
  recurrentRuleIdInput,
  recurrentRuleInput,
  recurrentRuleListInput,
  recurrentRuleReminderListInput,
  recurrentRuleUpdateInput,
  recoveryListInput,
} from "./recurrent-contracts";

type RecurrentRuleInput = ReturnType<typeof recurrentRuleInput.parse>;

function nextRun(input: RecurrentRuleInput, timezone: string) {
  const schedule = input.frequency === "monthly"
    ? { frequency: "monthly" as const, dayOfMonth: input.dayOfMonth }
    : { frequency: "weekly" as const, dayOfWeek: input.dayOfWeek };
  return computeNextRun(schedule, new Date(), timezone);
}

export function recurringRecoveryHandlers(db: PrismaClient, userId: string) {
  const validateLinks = async (input: RecurrentRuleInput) => {
    const [account, bucket] = await Promise.all([
      db.account.findFirst({ where: { id: input.accountId, userId, archivedAt: null } }),
      db.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } }),
    ]);
    if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
    if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
    if (account.currency !== input.currency || bucket.currency !== input.currency) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Cuenta, bucket y regla deben tener la misma moneda." });
    }
  };

  const nextRunAtFor = async (input: RecurrentRuleInput) => {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    return nextRun(input, user.timezone);
  };

  return {
    recurrentRuleList: (input: unknown) => {
      recurrentRuleListInput.parse(input ?? {});
      return db.recurrentRule.findMany({ where: { userId }, orderBy: { nextRunAt: "asc" } });
    },
    recurrentRuleListReminders: (input: unknown) => {
      const parsed = recurrentRuleReminderListInput.parse(input ?? {});
      return db.reminder.findMany({
        where: { userId, ...(parsed.status ? { status: parsed.status } : {}) },
        orderBy: { scheduledFor: "asc" },
      });
    },
    recurrentRuleCreate: async (input: unknown) => {
      const parsed = recurrentRuleInput.parse(input);
      await validateLinks(parsed);
      return db.recurrentRule.create({
        data: {
          ...parsed,
          dayOfMonth: parsed.frequency === "monthly" ? parsed.dayOfMonth : null,
          dayOfWeek: parsed.frequency === "weekly" ? parsed.dayOfWeek : null,
          userId,
          nextRunAt: await nextRunAtFor(parsed),
        },
      });
    },
    recurrentRuleUpdate: async (input: unknown) => {
      const parsed = recurrentRuleUpdateInput.parse(input);
      const current = await db.recurrentRule.findFirst({ where: { id: parsed.id, userId } });
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
      await validateLinks(parsed);
      return db.recurrentRule.update({
        where: { id: parsed.id },
        data: {
          ...parsed,
          dayOfMonth: parsed.frequency === "monthly" ? parsed.dayOfMonth : null,
          dayOfWeek: parsed.frequency === "weekly" ? parsed.dayOfWeek : null,
          nextRunAt: await nextRunAtFor(parsed),
        },
      });
    },
    recurrentRuleArchive: async (input: unknown) => {
      const { id } = recurrentRuleIdInput.parse(input);
      const changed = await db.recurrentRule.updateMany({ where: { id, userId }, data: { active: false } });
      if (!changed.count) throw new TRPCError({ code: "NOT_FOUND", message: "Regla no encontrada." });
      return { id };
    },
    recurrentRuleConfirmReminder: (input: unknown) => {
      const parsed = recurrentRuleConfirmReminderInput.parse(input);
      return confirmReminder(db, userId, parsed.id, parsed.amount);
    },
    recurrentRuleSkipReminder: (input: unknown) => {
      const { id } = recurrentRuleIdInput.parse(input);
      return skipReminder(db, userId, id);
    },
    recoveryList: (input: unknown) => {
      const parsed = recoveryListInput.parse(input);
      return listRecoveries(db, userId, parsed?.status ?? "open");
    },
    recoveryCancel: (input: unknown) => cancelRecovery(db, userId, recoveryCancellationInput.parse(input)),
    recoverySettle: (input: unknown) => settleRecovery(db, userId, recoverySettlementInput.parse(input)),
  };
}
