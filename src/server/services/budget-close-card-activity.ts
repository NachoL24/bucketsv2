import { money } from "@/lib/money";

type Amount = { toString(): string } | string | null;
type StatementLink = {
  kind: string;
  amountApplied: Amount;
  statement: { id: string; accountId: string; closedOn: Date; dueOn: Date };
};
type Row = {
  type: string;
  occurredAt: Date;
  accountToId: string | null;
  currencyTo: string | null;
  amountTo: Amount;
  cardStatementEntry?: StatementLink | null;
};

const day = (date: Date) => date.toISOString().slice(0, 10);
const zero = () => ({ charges: money("0"), payments: money("0") });
const totals = () => ({ closingMonth: zero(), followingMonth: zero() });
const serialize = (value: ReturnType<typeof totals>) => ({
  closingMonth: { charges: value.closingMonth.charges.toFixed(), payments: value.closingMonth.payments.toFixed() },
  followingMonth: { charges: value.followingMonth.charges.toFixed(), payments: value.followingMonth.payments.toFixed() },
});

// A breakdown of documented links, not a second liability calculation.
// The amounts are only the booked activity in the two displayed months.
export function summarizeBudgetCloseCardActivity(input: {
  start: Date; cutoff: Date; followingEnd: Date; asOf: Date; nextMonth: string;
  movements: Row[];
  accounts: { id: string; name: string; type: string; currency: string }[];
}) {
  const cards = new Map(input.accounts.filter((account) => account.type === "credit_card").map((account) => [
    account.id, { account, unlinked: totals(), linked: new Map<string, { statement: StatementLink["statement"]; activity: ReturnType<typeof totals> }>() },
  ]));
  for (const movement of input.movements) {
    if (movement.occurredAt < input.start || movement.occurredAt >= input.followingEnd || movement.occurredAt > input.asOf) continue;
    const card = movement.accountToId ? cards.get(movement.accountToId) : undefined;
    if (!card || movement.currencyTo !== card.account.currency || movement.amountTo === null) continue;
    const kind = movement.type === "credit_expense" ? "charges" : movement.type === "credit_payment" ? "payments" : null;
    if (!kind) continue;
    const booked = money(movement.amountTo.toString());
    if (!booked.gt(0)) continue;
    const period = movement.occurredAt < input.cutoff ? "closingMonth" : "followingMonth";
    const link = movement.cardStatementEntry;
    if (!link || link.statement.accountId !== card.account.id ||
        (kind === "charges" ? link.kind !== "charge" : link.kind !== "payment")) {
      card.unlinked[period][kind] = card.unlinked[period][kind].plus(booked);
      continue;
    }
    const applied = kind === "payments" && link.amountApplied !== null ? money(link.amountApplied.toString()) : booked;
    if (!applied.gt(0) || applied.gt(booked) || (kind === "payments" && link.amountApplied === null)) {
      card.unlinked[period][kind] = card.unlinked[period][kind].plus(booked);
      continue;
    }
    const group = card.linked.get(link.statement.id) ?? { statement: link.statement, activity: totals() };
    group.activity[period][kind] = group.activity[period][kind].plus(applied);
    card.linked.set(link.statement.id, group);
    card.unlinked[period][kind] = card.unlinked[period][kind].plus(booked.minus(applied));
  }
  return Array.from(cards.values(), ({ account, linked, unlinked }) => ({
    id: account.id, name: account.name, currency: account.currency,
    statements: Array.from(linked.values())
      .sort((a, b) => +a.statement.closedOn - +b.statement.closedOn || a.statement.id.localeCompare(b.statement.id))
      .map(({ statement, activity }) => ({
        id: statement.id, closedOn: day(statement.closedOn), dueOn: day(statement.dueOn),
        position: day(statement.closedOn) < `${input.nextMonth}-01` ? "closed_by_cutoff" as const : "closes_after_cutoff" as const,
        ...serialize(activity),
      })),
    unlinked: serialize(unlinked),
  }));
}
