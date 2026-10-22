import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@prisma/client";

export function contactGross(
  entries: {
    amount: { toString(): string };
    kind: string;
    sourceMovement?: { source: string; type: string } | null;
  }[],
) {
  let credit = new Decimal(0),
    debt = new Decimal(0);
  for (const e of entries) {
    const amount = new Decimal(e.amount.toString());
    // Before ledger kinds existed, MCP receipts kept source=mcp and kind=adjustment.
    // An incoming cash movement with a negative contact entry reduces credit;
    // it is not a new payable. Interpret the immutable history without rewriting it.
    const kind =
      e.kind === "adjustment" && e.sourceMovement
        ? (e.sourceMovement.source === "recovery" ||
          (e.sourceMovement.type === "income" && amount.lt(0)))
          ? "receipt"
          : e.sourceMovement.type === "contact_expense"
            ? "expense_debt"
            : ["expense", "credit_expense"].includes(e.sourceMovement.type)
              ? "credit_adjustment"
              : e.kind
        : e.kind;
    if (["expense_debt", "payment", "offset_debt"].includes(kind))
      debt = debt.minus(amount);
    else if (kind === "adjustment" && amount.lt(0)) debt = debt.minus(amount);
    else credit = credit.plus(amount);
  }
  return { credit, debt, net: credit.minus(debt) };
}

/** Wealth positions reuse contact-workspace classification and legacy lineage rules. */
export async function getContactWealthPositions(db: PrismaClient | Prisma.TransactionClient, userId: string) {
  const [ledgerEntries, legacyMovements] = await Promise.all([
    db.contactLedgerEntry.findMany({
      where: { userId },
      select: {
        currency: true,
        amount: true,
        kind: true,
        sourceMovement: { select: { source: true, type: true } },
      },
    }),
    db.movement.findMany({
      where: { userId, aRecuperar: { gt: 0 }, contactLedgerEntries: { none: {} } },
      select: {
        currencyFrom: true,
        currencyTo: true,
        recoveries: { where: { status: "open" }, select: { amount: true } },
      },
    }),
  ]);

  const credit: Record<string, Decimal> = { ARS: new Decimal(0), USD: new Decimal(0) };
  const debt: Record<string, Decimal> = { ARS: new Decimal(0), USD: new Decimal(0) };
  for (const currency of ["ARS", "USD"] as const) {
    const totals = contactGross(ledgerEntries.filter((entry) => entry.currency === currency));
    credit[currency] = totals.credit;
    debt[currency] = totals.debt;
  }

  const legacy: Record<string, Decimal> = { ARS: new Decimal(0), USD: new Decimal(0) };
  for (const movement of legacyMovements) {
    const currency = movement.currencyFrom ?? movement.currencyTo;
    if (!currency || !(currency in legacy)) continue;
    for (const recovery of movement.recoveries) {
      legacy[currency] = legacy[currency]!.plus(recovery.amount.toString());
    }
  }

  const rows = (values: Record<string, Decimal>) => (["ARS", "USD"] as const).map((currency) => ({
    currency,
    amount: values[currency]!.toString(),
  }));
  return {
    contactCreditByCurrency: rows(credit),
    contactDebtByCurrency: rows(debt),
    legacyRecoveryByCurrency: rows(legacy),
  };
}
