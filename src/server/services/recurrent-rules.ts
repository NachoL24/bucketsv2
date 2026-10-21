import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { computeNextRun, type RecurrentSchedule } from "@/lib/dates";
import { createMovement } from "./movements";

function conflict(message: string): never {
  throw new TRPCError({ code: "CONFLICT", message });
}

function scheduleOf(rule: { frequency: "monthly" | "weekly"; dayOfMonth: number | null; dayOfWeek: number | null }): RecurrentSchedule {
  return rule.frequency === "monthly"
    ? { frequency: "monthly", dayOfMonth: rule.dayOfMonth! }
    : { frequency: "weekly", dayOfWeek: rule.dayOfWeek! };
}

/** Materializes every overdue occurrence. Claim + snapshot are one transaction. */
export async function materializeDueRules(db: PrismaClient, now = new Date()) {
  let created = 0;
  const rules = await db.recurrentRule.findMany({
    where: { active: true, nextRunAt: { lte: now } },
    include: { user: { select: { timezone: true } } },
  });

  for (const rule of rules) {
    let scheduledAt = rule.nextRunAt;
    while (scheduledAt <= now) {
      const nextRunAt = computeNextRun(scheduleOf(rule), scheduledAt, rule.user.timezone);
      const scheduledFor = new Date(`${formatInTimeZone(scheduledAt, rule.user.timezone, "yyyy-MM-dd")}T00:00:00.000Z`);
      const materialized = await db.$transaction(async (tx) => {
        const claimed = await tx.recurrentRule.updateMany({
          where: { id: rule.id, active: true, nextRunAt: scheduledAt },
          data: { nextRunAt },
        });
        if (!claimed.count) return false;
        try {
          await tx.reminder.create({ data: {
            userId: rule.userId, recurrentRuleId: rule.id, scheduledFor,
            accountId: rule.accountId, bucketId: rule.bucketId,
            amountExpected: rule.amountExpected, currency: rule.currency, description: rule.name,
          } });
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
        }
        return true;
      });
      if (!materialized) break;
      created++;
      scheduledAt = nextRunAt;
    }
  }
  return created;
}

export async function confirmReminder(db: PrismaClient, userId: string, reminderId: string, amount?: string) {
  return db.$transaction(async (tx) => {
    const claimed = await tx.reminder.updateMany({ where: { id: reminderId, userId, status: "pending" }, data: { status: "confirmed", respondedAt: new Date() } });
    if (!claimed.count) conflict("Recordatorio ya fue respondido o no existe.");
    const reminder = await tx.reminder.findFirst({ where: { id: reminderId, userId } });
    if (!reminder) conflict("Recordatorio ya fue respondido o no existe.");
    const [account, user] = await Promise.all([
      tx.account.findFirst({ where: { id: reminder.accountId, userId, archivedAt: null } }),
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    ]);
    if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
    const actualAmount = amount ?? reminder.amountExpected.toString();
    const occurredAt = fromZonedTime(`${reminder.scheduledFor.toISOString().slice(0, 10)}T12:00:00`, user.timezone).toISOString();
    return createMovement(tx, userId, account.type === "credit_card"
      ? { type: "credit_expense", accountToId: reminder.accountId, bucketId: reminder.bucketId, amountTo: actualAmount, occurredAt, description: reminder.description }
      : { type: "expense", accountFromId: reminder.accountId, bucketId: reminder.bucketId, amountFrom: actualAmount, occurredAt, description: reminder.description },
      { source: "recurrent", recurrentRuleId: reminder.recurrentRuleId, reminderId: reminder.id });
  });
}

export async function skipReminder(db: PrismaClient, userId: string, reminderId: string) {
  const skipped = await db.reminder.updateMany({ where: { id: reminderId, userId, status: "pending" }, data: { status: "skipped", respondedAt: new Date() } });
  if (!skipped.count) conflict("Recordatorio ya fue respondido o no existe.");
  return { id: reminderId };
}
