import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { budgetCloseMonth } from "../features/budget-close-contracts";

export const budgetCloseCutoffInput = z.object({
  month: budgetCloseMonth.refine((month) => month >= "2000-01", "El mes debe ser de 2000 en adelante."),
}).strict();

function next(month: string) {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
}

export function cutoffCalendar(timeZone: string) {
  const calendar = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" });
  function monthOf(date: Date) {
    const parts = calendar.formatToParts(date);
    const part = (type: "month" | "year") => parts.find((item) => item.type === type)!.value;
    return `${part("year")}-${part("month")}`;
  }
  // Find the real first instant in the local calendar month, including zones
  // with offset transitions at the month boundary. Bracket UTC midnight using
  // an offset buffer wider than supported IANA offsets.
  function firstLocalInstant(month: string) {
    const midnight = Date.parse(`${month}-01T00:00:00.000Z`);
    let low = midnight - 2 * 86_400_000;
    let high = midnight + 2 * 86_400_000;
    if (!Number.isFinite(midnight) || monthOf(new Date(low)) >= month || monthOf(new Date(high)) !== month) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se pudo verificar el límite del mes local." });
    }
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (monthOf(new Date(mid)) < month) low = mid;
      else high = mid;
    }
    return new Date(high);
  }
  return { monthOf, firstLocalInstant };
}

export async function getBudgetCloseCutoff(db: PrismaClient, userId: string, args: unknown, asOf = new Date()) {
  const { month } = budgetCloseCutoffInput.parse(args);
  return db.$transaction(async (tx) => {
    const { timezone } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const { monthOf, firstLocalInstant } = cutoffCalendar(timezone);
    if (month >= monthOf(asOf)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Elegí un mes que ya haya terminado en tu zona horaria." });
    }
    const nextMonth = next(month);
    const start = firstLocalInstant(month);
    const cut = firstLocalInstant(nextMonth);
    const nextEnd = firstLocalInstant(next(nextMonth));
    const inClosedMonth = { userId, occurredAt: { gte: start, lt: cut } };
    const [closed, backfilled, edited, following, draft] = await Promise.all([
      tx.movement.count({ where: inClosedMonth }),
      tx.movement.count({ where: { ...inClosedMonth, createdAt: { gte: cut, lte: asOf } } }),
      tx.movement.count({ where: { ...inClosedMonth, createdAt: { lt: cut }, updatedAt: { gte: cut, lte: asOf } } }),
      tx.movement.count({ where: { userId, occurredAt: { gte: cut, lt: nextEnd, lte: asOf } } }),
      tx.budgetCloseDraft.findUnique({
        where: { userId_month: { userId, month } },
        select: { updatedAt: true, revision: true },
      }),
    ]);
    return {
      mode: "read_only" as const,
      month, nextMonth, timeZone: timezone,
      asOf: asOf.toISOString(), startInclusive: start.toISOString(), cutoffExclusive: cut.toISOString(),
      activity: {
        closedMonth: closed,
        closedMonthEnteredAfterCutoff: backfilled,
        closedMonthEditedAfterCutoff: edited,
        nextMonthKeptSeparate: following,
      },
      draft: draft ? { savedAt: draft.updatedAt.toISOString(), revision: draft.revision, isHistoricalSnapshot: false as const } : null,
      outcome: {
        historicalAmountsAvailable: false as const,
        canApply: false as const,
        reasons: ["NO_RECONCILED_OPENING_SNAPSHOT", "NO_APPLY_WORKFLOW"] as const,
        ordinaryEnvelopeOpeningTarget: "0",
        treatment: {
          surplus: "return_to_unassigned" as const,
          negative: "stay_in_closed_month" as const,
          carry: ["protected_money", "unpaid_card_debt", "future_installments", "contact_payables"] as const,
          followingMonthActivity: "leave_untouched" as const,
        },
      },
    };
  }, { isolationLevel: "RepeatableRead" });
}
