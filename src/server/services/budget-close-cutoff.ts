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

const cutoffCache = new Map<string, number | null>();
const maxCachedCutoffs = 96;
const offsetWindowMs = 26 * 60 * 60 * 1000;

function rememberCutoff(key: string, cutoff: number | null) {
  if (cutoffCache.size >= maxCachedCutoffs) cutoffCache.delete(cutoffCache.keys().next().value!);
  cutoffCache.set(key, cutoff);
}

export function cutoffCalendar(timeZone: string) {
  const calendar = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" });
  function monthOf(date: Date) {
    const parts = calendar.formatToParts(date);
    const part = (type: "month" | "year") => parts.find((item) => item.type === type)!.value;
    return `${part("year")}-${part("month")}`;
  }
  function ambiguous(): never {
    throw new TRPCError({ code: "BAD_REQUEST", message: "No se pudo verificar un único corte: el reloj local vuelve al mes anterior." });
  }

  // Month membership is not monotonic across a rollback. IANA UTC offsets and
  // transitions use whole seconds; check each second across the UTC-offset
  // window around midnight. Never provide one range for a split local month.
  function firstLocalInstant(month: string) {
    const key = `${timeZone}:${month}`;
    const cached = cutoffCache.get(key);
    if (cached === null) ambiguous();
    if (cached !== undefined) return new Date(cached);

    const midnight = Date.parse(`${month}-01T00:00:00.000Z`);
    const low = midnight - offsetWindowMs;
    const high = midnight + offsetWindowMs;
    if (!Number.isFinite(midnight) || monthOf(new Date(low)) >= month || monthOf(new Date(high)) !== month) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se pudo verificar el límite del mes local." });
    }
    const targetLabel = calendar.format(high);
    let first: number | undefined;
    for (let instant = low + 1000; instant <= high; instant += 1000) {
      if (calendar.format(instant) === targetLabel) first ??= instant;
      else if (first !== undefined) {
        rememberCutoff(key, null);
        ambiguous();
      }
    }
    if (first === undefined) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se pudo verificar el límite del mes local." });
    }
    rememberCutoff(key, first);
    return new Date(first);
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
