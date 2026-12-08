import type { Prisma } from "@prisma/client";
import { money } from "@/lib/money";

export async function readBudgetMonthCloseInstallments(
  tx: Prisma.TransactionClient, userId: string, start: Date, asOf: Date, nextMonth: string,
) {
  const [items, manual] = await Promise.all([
    tx.installment.findMany({
      where: { userId, OR: [
        { status: "planned", movementId: null },
        { movement: { occurredAt: { gte: start, lte: asOf } } },
      ] }, orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      select: { id: true, amount: true, dueDate: true, movementId: true,
        series: { select: { cardId: true, currency: true } } },
    }),
    tx.movement.findMany({
      where: { userId, type: "credit_expense", occurredAt: { gte: start, lte: asOf },
        installment: null, convertedSeries: null },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: { id: true, accountToId: true, occurredAt: true, currencyTo: true, amountTo: true },
    }),
  ]);
  const charges = new Map<string, { movementId: string; occurredAt: string }[]>();
  for (const row of manual) {
    if (!row.accountToId || !row.currencyTo || !row.amountTo?.gt(0)) continue;
    const key = `${row.accountToId}:${row.currencyTo}:${money(row.amountTo.toString()).toFixed()}`;
    const list = charges.get(key) ?? [];
    list.push({ movementId: row.id, occurredAt: row.occurredAt.toISOString() });
    charges.set(key, list);
  }
  const posted = [];
  const pending = [];
  const possibleOverlaps = [];
  for (const row of items) {
    const { cardId, currency } = row.series;
    const amount = money(row.amount.toString()).toFixed();
    const dueOn = row.dueDate.toISOString().slice(0, 10);
    const common = { id: row.id, cardId, currency, amount, dueOn };
    if (row.movementId) {
      posted.push({ ...common, movementId: row.movementId });
      continue;
    }
    pending.push({ ...common, dueThroughOpeningMonth: dueOn.slice(0, 7) <= nextMonth });
    // A match is a prompt to check, not proof and never a deduction override.
    if (dueOn.slice(0, 7) < start.toISOString().slice(0, 7) || dueOn.slice(0, 7) > nextMonth) continue;
    const possibles = charges.get(`${cardId}:${currency}:${amount}`) ?? [];
    if (possibles.length) possibleOverlaps.push({ ...common, charges: possibles });
  }
  return { posted, pending, possibleOverlaps };
}
