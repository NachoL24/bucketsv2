import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { assessHistoricalCashEvidence, compareHistoricalAccountAnchors, historicalAccountAnchorInput } from "./historical-account-anchors";
import { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";
import { planBudgetMonthCloseOffsets } from "./budget-month-close-offsets";
import { readBudgetCloseReconstruction } from "./budget-close-reconstruction";
import { budgetCloseMonth } from "../features/budget-close-contracts";

export const budgetCloseCutoffQueryInput = z.object({
  month: budgetCloseMonth.refine((month) => month >= "2000-01", "El mes debe ser de 2000 en adelante."),
  reconstruct: z.boolean().optional(),
}).strict();

export const budgetCloseCutoffInput = budgetCloseCutoffQueryInput.extend({
  accountAnchors: z.array(historicalAccountAnchorInput).min(1).max(500).optional(),
  openingPlan: z.object({
    protectedBucketIds: z.array(z.string().uuid()).max(500).refine((ids) => new Set(ids).size === ids.length,
      "No repitas sobres protegidos."),
  }).strict().optional(),
}).strict().refine(({ accountAnchors }) =>
  !accountAnchors || new Set(accountAnchors.map(({ accountId }) => accountId)).size === accountAnchors.length,
  { path: ["accountAnchors"], message: "No repitas cuentas en los saldos de referencia." });

function next(month: string) {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
}

const buenosAires = "America/Argentina/Buenos_Aires";
const firstVerifiedArtBoundary = "2010-01";
const lastVerifiedArtBoundary = "2028-01";

function unsupportedTimeZone(): never {
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: "El corte histórico aún no está habilitado para esta zona horaria.",
  });
}

export function cutoffCalendar(timeZone: string) {
  // A single interval requires a verified, fixed offset. No generic fallback
  // for IANA zones with clock changes, and no scan inside the DB transaction.
  const isArt = timeZone === buenosAires;
  if (!isArt && timeZone !== "UTC" && timeZone !== "Etc/UTC") unsupportedTimeZone();
  const addMs = isArt ? 3 * 60 * 60 * 1000 : 0;
  const calendar = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function parts(date: Date) {
    return Object.fromEntries(calendar.formatToParts(date).map(({ type, value }) => [type, value]));
  }
  function monthOf(date: Date) {
    const { year, month } = parts(date);
    return `${year}-${month}`;
  }

  function firstLocalInstant(month: string) {
    // IANA's Buenos Aires series has no transitions in this reviewed window.
    // Keep an explicit end to avoid assuming future legislative changes cannot
    // happen. The end is an inclusive boundary, not another month to close.
    if (isArt && (month < firstVerifiedArtBoundary || month > lastVerifiedArtBoundary)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "La fecha está fuera del intervalo histórico verificado para Buenos Aires.",
      });
    }
    const cut = new Date(Date.parse(`${month}-01T00:00:00.000Z`) + addMs);
    if (!Number.isFinite(+cut)) throw new TRPCError({ code: "BAD_REQUEST", message: "Mes inválido." });
    const { year, month: actualMonth, day, hour, minute, second } = parts(cut);
    const previous = monthOf(new Date(+cut - 1));
    // Fail closed if the server's time-zone data differs from the verified
    // boundary specification; do not emit an estimated cutoff.
    if (`${year}-${actualMonth}` !== month || day !== "01" || hour !== "00" ||
        minute !== "00" || second !== "00" || previous >= month) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "El límite local no coincide con el horario verificado." });
    }
    return cut;
  }

  return { monthOf, firstLocalInstant };
}

export function getBudgetCloseCutoff(db: PrismaClient, userId: string, args: unknown, asOf = new Date()) {
  const input = budgetCloseCutoffInput.parse(args);
  return db.$transaction((tx) => readBudgetCloseCutoff(tx, userId, input, asOf), { isolationLevel: "RepeatableRead" });
}

/** Share the cutoff and exact ledger reads with an enclosing preview/confirmation transaction. */
export async function readBudgetCloseCutoff(
  tx: Prisma.TransactionClient, userId: string, input: z.infer<typeof budgetCloseCutoffInput>, asOf: Date,
) {
  const { month, reconstruct, accountAnchors, openingPlan } = input;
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
  const [closed, backfilled, edited, following, draft, reconstruction] = await Promise.all([
    tx.movement.count({ where: inClosedMonth }),
    tx.movement.count({ where: { ...inClosedMonth, createdAt: { gte: cut, lte: asOf } } }),
    tx.movement.count({ where: { ...inClosedMonth, createdAt: { lt: cut }, updatedAt: { gte: cut, lte: asOf } } }),
    tx.movement.count({ where: { userId, occurredAt: { gte: cut, lt: nextEnd, lte: asOf } } }),
    tx.budgetCloseDraft.findUnique({
      where: { userId_month: { userId, month } },
      select: { updatedAt: true, revision: true },
    }),
    (reconstruct || accountAnchors || openingPlan) ? readBudgetCloseReconstruction(tx, userId, { start, cutoff: cut, followingEnd: nextEnd, asOf, month, nextMonth }) : undefined,
  ]);
  const confirmedAccountIds = new Set(reconstruction?.accounts.map(({ id }) => id));
  if (accountAnchors?.some(({ accountId }) => !confirmedAccountIds.has(accountId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Hay una cuenta de referencia que no pertenece a este diagnóstico." });
  }
  if (openingPlan && reconstruction) {
    const ids = new Set(reconstruction.envelopes.map(({ id }) => id));
    if (openingPlan.protectedBucketIds.some((id) => !ids.has(id)))
      throw new TRPCError({ code: "BAD_REQUEST", message: "Hay un sobre protegido que no pertenece a este diagnóstico." });
  }
  const accountComparison = reconstruction
    ? compareHistoricalAccountAnchors(reconstruction.accounts, accountAnchors ?? [])
    : null;
  const envelopeOpening = reconstruction && openingPlan
    ? projectHistoricalEnvelopeOpening(reconstruction.envelopes, openingPlan.protectedBucketIds)
    : null;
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
    ...(reconstruction ? { reconstruction } : {}),
    ...(accountAnchors && accountComparison ? { accountComparison } : {}),
    ...(reconstruction && accountComparison ? {
      cashEvidence: assessHistoricalCashEvidence(reconstruction.accounts, accountComparison),
    } : {}),
    ...(envelopeOpening ? {
      envelopeOpening,
      openingBlockers: planBudgetMonthCloseOffsets(envelopeOpening).blockers,
    } : {}),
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
}
