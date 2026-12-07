import type { Prisma } from "@prisma/client";
import Decimal from "decimal.js";
import { z } from "zod";

import { money } from "@/lib/money";
import { calendarDay, localCardDay, statementDate } from "../services/card-statements";
import { contactGross } from "../services/contact-wealth";
import type { CardCoverage } from "../services/spendable-budget";

const dateInput = statementDate;

const positiveAmount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine((value) => money(value).gt(0));

export const confirmation = z.object({
  recoveryId: z.string().uuid(),
  amount: positiveAmount,
  receivedBy: dateInput,
  statementDueOn: dateInput.optional(),
  priorStatementPayments: z.array(z.object({
    paymentMovementId: z.string().uuid(), statementClosedOn: dateInput, amountApplied: positiveAmount,
  }).strict()).max(20).optional(),
}).strict();

type Confirmation = z.infer<typeof confirmation>;

const day = localCardDay;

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
      id: true, source: true, type: true, occurredAt: true, amountTo: true, currencyTo: true,
      contactLedgerEntries: { where: { userId, reversal: null, reversesEntryId: null },
        select: { contactId: true, currency: true, amount: true, kind: true } },
      accountTo: { select: { id: true, userId: true, type: true, currency: true, archivedAt: true } },
      cardStatementEntry: { select: { kind: true, statement: { select: { accountId: true, closedOn: true, dueOn: true } } } },
    } } },
  });
  const byId = new Map(open.map((row) => [row.id, row]));
  const today = day(now);
  const byCharge = new Map<string, {
    card: CardCoverage; charge: Decimal; occurredAt: Date;
    contact?: { id: string; linkedCredit: Decimal };
    prior: NonNullable<Confirmation["priorStatementPayments"]>;
  }>();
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
    const linked = m.cardStatementEntry;
    const storedDue = linked?.kind === "charge" && linked.statement.accountId === a.id &&
      day(m.occurredAt) <= calendarDay(linked.statement.closedOn) ? calendarDay(linked.statement.dueOn) : null;
    if (linked && (!storedDue || (row.statementDueOn && storedDue !== row.statementDueOn))) {
      decisions.push({ recoveryId: row.recoveryId, status: "statement_due_conflict" });
      continue;
    }
    const due = storedDue ?? row.statementDueOn;
    if (!due) {
      decisions.push({ recoveryId: row.recoveryId, status: "verified_statement_due_required" });
      continue;
    }
    if (row.receivedBy < today || row.receivedBy >= due || day(m.occurredAt) >= due) {
      decisions.push({ recoveryId: row.recoveryId, status: "not_confirmed_before_due_or_overdue" });
      continue;
    }
    // Recovery identifies a purchase, not a contact. Attribute credit only
    // through active, owned ledger entries for that exact purchase and currency.
    const ledger = (m.contactLedgerEntries ?? []).filter((e) => e.currency === a.currency);
    const owners = [...new Set(ledger.map((e) => e.contactId))].map((id) => ({
      id, linkedCredit: contactGross(ledger.filter((e) => e.contactId === id)
        .map((entry) => ({ ...entry, sourceMovement: m }))).credit,
    })).filter((owner) => owner.linkedCredit.gt(0));
    if (owners.length > 1) {
      decisions.push({ recoveryId: row.recoveryId, status: "ambiguous_contact_credit_for_card_coverage" });
      continue;
    }
    const existing = byCharge.get(m.id);
    const amount = money(existing?.card.amount ?? "0").plus(row.amount);
    byCharge.set(m.id, {
      charge: money(m.amountTo.toString()), occurredAt: m.occurredAt, card: { cardId: a.id, amount: amount.toString() },
      contact: owners[0],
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
    select: {
      id: true, type: true, occurredAt: true, accountFromId: true, amountFrom: true, accountToId: true, amountTo: true,
      cardStatementEntry: { select: {
        kind: true, amountApplied: true, statement: { select: { accountId: true, closedOn: true } },
      } },
    },
  });
  for (const { card, charge, occurredAt, prior, contact } of byCharge.values()) {
    const evidence = new Map(prior.map((p) => [p.paymentMovementId, p]));
    if (evidence.size !== prior.length) evidence.clear();
    const reductions = movements.filter((m) => m.occurredAt >= occurredAt).map((m) => {
      const debit = money(m.accountFromId === card.cardId ? m.amountFrom?.toString() ?? "0" : "0");
      const credit = money(m.accountToId === card.cardId ? m.amountTo?.toString() ?? "0" : "0");
      if (m.type !== "credit_payment") return Decimal.max(0, debit.minus(credit));
      const known = m.cardStatementEntry;
      const verified = known
        ? known.kind === "payment" && known.statement.accountId === card.cardId && known.amountApplied
          ? { amountApplied: known.amountApplied.toString(), statementClosedOn: calendarDay(known.statement.closedOn) }
          : undefined
        : evidence.get(m.id);
      const priorAmount = verified && m.accountToId === card.cardId &&
        verified.statementClosedOn < day(occurredAt) && money(verified.amountApplied).lte(credit)
        ? money(verified.amountApplied) : money("0");
      return Decimal.max(0, debit.plus(credit).minus(priorAmount));
    });
    const amount = Decimal.min(money(card.amount), outstandingFloor(charge, reductions));
    if (amount.gt(0)) cards.push({ cardId: card.cardId, amount: amount.toString(),
      ...(contact ? { contactCredit: {
        contactId: contact.id, amount: Decimal.min(amount, contact.linkedCredit).toString(),
      } } : {}),
    });
  }
  return { cards, decisions };
}
