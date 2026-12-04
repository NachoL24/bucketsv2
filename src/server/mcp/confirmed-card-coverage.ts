import type { Prisma } from "@prisma/client";
import Decimal from "decimal.js";
import { z } from "zod";

import { money } from "@/lib/money";
import type { CardCoverage } from "../services/spendable-budget";

const dateInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Expected a valid calendar date");

const positiveAmount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine((value) => money(value).gt(0));

export const confirmation = z.object({
  recoveryId: z.string().uuid(),
  amount: positiveAmount,
  receivedBy: dateInput,
  statementDueOn: dateInput,
  priorStatementPayments: z.array(z.object({
    paymentMovementId: z.string().uuid(), statementClosedOn: dateInput, amountApplied: positiveAmount,
  }).strict()).max(20).optional(),
}).strict();

type Confirmation = z.infer<typeof confirmation>;

function day(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
}

export function outstandingFloor(charge: Decimal, reductions: Decimal[]) {
  return Decimal.max(0, reductions.reduce((unpaid, reduction) => unpaid.minus(reduction), charge));
}

export async function readConfirmedCardCoverage(
  tx: Prisma.TransactionClient, userId: string, confirmations: Confirmation[], now = new Date(),
) {
  const ids = new Set(confirmations.map((row) => row.recoveryId));
  if (ids.size !== confirmations.length) throw new Error("No se puede contar dos veces el mismo recupero.");
  const cards: CardCoverage[] = [];
  const decisions: Array<{ recoveryId: string; status: string }> = [];
  if (!ids.size) return { cards, decisions };

  const open = await tx.recovery.findMany({
    where: { userId, id: { in: [...ids] }, status: "open", movement: { is: { userId } } },
    select: { id: true, amount: true, currency: true, movement: { select: {
      id: true, type: true, occurredAt: true, amountTo: true, currencyTo: true,
      accountTo: { select: { id: true, userId: true, type: true, currency: true, archivedAt: true } },
    } } },
  });
  const byId = new Map(open.map((row) => [row.id, row]));
  const today = day(now);
  const byCharge = new Map<string, { card: CardCoverage; charge: Decimal; occurredAt: Date; prior: NonNullable<Confirmation["priorStatementPayments"]> }>();
  for (const row of confirmations) {
    const r = byId.get(row.recoveryId);
    if (!r || money(row.amount).gt(r.amount.toString())) {
      // A settled, foreign, or unverifiable recovery never reduces the hold.
      decisions.push({ recoveryId: row.recoveryId, status: "not_open_or_invalid_amount" });
      continue;
    }
    const m = r.movement;
    const a = m.accountTo;
    if (m.type !== "credit_expense" || !m.amountTo || !a || a.userId !== userId ||
        a.type !== "credit_card" || a.archivedAt || r.currency !== a.currency || m.currencyTo !== a.currency) {
      decisions.push({ recoveryId: row.recoveryId, status: "no_eligible_matched_card_charge" });
      continue;
    }
    if (row.receivedBy < today || row.receivedBy >= row.statementDueOn || day(m.occurredAt) >= row.statementDueOn) {
      decisions.push({ recoveryId: row.recoveryId, status: "not_confirmed_before_due_or_overdue" });
      continue;
    }
    const existing = byCharge.get(m.id);
    const amount = money(existing?.card.amount ?? "0").plus(row.amount);
    byCharge.set(m.id, {
      charge: money(m.amountTo.toString()), occurredAt: m.occurredAt, card: { cardId: a.id, amount: amount.toString() },
      // When several recoveries refer to the same charge, require identical
      // evidence on all of them before excluding prior-statement payments.
      prior: existing && JSON.stringify(existing.prior) !== JSON.stringify(row.priorStatementPayments ?? [])
        ? [] : (row.priorStatementPayments ?? []),
    });
    decisions.push({ recoveryId: row.recoveryId, status: "eligible_subject_to_unpaid_and_reserve_limits" });
  }

  // The v1 ledger has no charge-level allocations for card payments. A later payment or
  // credit of unknown allocation could have reduced this charge; subtract it conservatively.
  const groups = new Map<string, Date>();
  for (const { card, occurredAt } of byCharge.values()) {
    const first = groups.get(card.cardId);
    if (!first || occurredAt < first) groups.set(card.cardId, occurredAt);
  }
  if (!groups.size) return { cards, decisions };
  const movements = await tx.movement.findMany({
    where: { userId, OR: [...groups].flatMap(([id, first]) => [
      { accountFromId: id, occurredAt: { gte: first } },
      { accountToId: id, occurredAt: { gte: first } },
    ]) },
    select: { id: true, type: true, occurredAt: true, accountFromId: true, amountFrom: true, accountToId: true, amountTo: true },
  });
  for (const { card, charge, occurredAt, prior } of byCharge.values()) {
    const evidence = new Map(prior.map((p) => [p.paymentMovementId, p]));
    if (evidence.size !== prior.length) evidence.clear();
    const reductions = movements.filter((m) => m.occurredAt >= occurredAt).map((m) => {
      const debit = money(m.accountFromId === card.cardId ? m.amountFrom?.toString() ?? "0" : "0");
      const credit = money(m.accountToId === card.cardId ? m.amountTo?.toString() ?? "0" : "0");
      if (m.type !== "credit_payment") return Decimal.max(0, debit.minus(credit));
      const verified = evidence.get(m.id);
      const priorAmount = verified && m.accountToId === card.cardId &&
        verified.statementClosedOn < day(occurredAt) && money(verified.amountApplied).lte(credit)
        ? money(verified.amountApplied) : money("0");
      return Decimal.max(0, debit.plus(credit).minus(priorAmount));
    });
    const amount = Decimal.min(money(card.amount), outstandingFloor(charge, reductions));
    if (amount.gt(0)) cards.push({ cardId: card.cardId, amount: amount.toString() });
  }
  return { cards, decisions };
}
