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

type OpenCardCreditRow = Parameters<typeof contactGross>[0][number] & {
  sourceMovementId: string | null;
  reversesEntryId: string | null;
  reversal: { id: string } | null;
  sourceMovement: {
    source: string;
    type: string;
    recoveries: { id: string; amount: { toString(): string }; currency?: string }[];
  } | null;
};

export type ContactBudgetPosition = {
  contactId: string;
  name: string;
  currency: "ARS" | "USD";
  grossPayable: string;
  grossCredit: string;
  excludedCardCredit: string;
  nettableCredit: string;
  netPayable: string;
};

const positive = (amount: Decimal) => Decimal.max(amount, 0);

/** Reserve still-open credit claims on card purchases for their own card, not unrelated payables. */
export function excludedOpenCardCredit(rows: OpenCardCreditRow[], currency: string): Decimal {
  const grouped = new Map<string, { credit: Decimal; open: Map<string, Decimal> }>();
  for (const row of rows) {
    const movement = row.sourceMovement;
    if (row.reversal || row.reversesEntryId || !row.sourceMovementId || movement?.type !== "credit_expense") continue;
    const linked = grouped.get(row.sourceMovementId) ?? { credit: new Decimal(0), open: new Map() };
    linked.credit = linked.credit.plus(contactGross([row]).credit);
    for (const recovery of movement.recoveries) {
      // Older callers already constrain the nested recovery query to this currency.
      if (recovery.currency === undefined || recovery.currency === currency) {
        linked.open.set(recovery.id, positive(new Decimal(recovery.amount.toString())));
      }
    }
    grouped.set(row.sourceMovementId, linked);
  }
  let excluded = new Decimal(0);
  for (const { credit, open } of grouped.values()) {
    const outstanding = [...open.values()].reduce((total, amount) => total.plus(amount), new Decimal(0));
    excluded = excluded.plus(Decimal.min(positive(credit), outstanding));
  }
  return excluded;
}

type ContactBudgetLedgerRow = OpenCardCreditRow & {
  contactId: string;
  contact: { name: string };
  currency: ContactBudgetPosition["currency"];
};

export function contactBudgetPositions(rows: ContactBudgetLedgerRow[]): ContactBudgetPosition[] {
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.contactId}:${row.currency}`;
    const entries = grouped.get(key) ?? [];
    entries.push(row);
    grouped.set(key, entries);
  }
  return [...grouped.values()].map((entries): ContactBudgetPosition => {
    const { contactId, contact, currency } = entries[0]!;
    const { debt, credit } = contactGross(entries);
    // A pending claim can offset a real payable to the same person; it is
    // never cash. The budget engine separately avoids reusing the same credit
    // as confirmed funding for a card.
    const nettableCredit = positive(credit);
    const netPayable = positive(positive(debt).minus(nettableCredit));
    return { contactId, name: contact.name, currency, grossPayable: debt.toString(), grossCredit: credit.toString(),
      excludedCardCredit: "0", nettableCredit: nettableCredit.toString(),
      netPayable: netPayable.toString() };
  }).sort((a, b) => a.contactId.localeCompare(b.contactId) || a.currency.localeCompare(b.currency));
}

type ProjectedContactReceipt = {
  recoveryId: string;
  movementId: string;
  currency: ContactBudgetPosition["currency"];
  amount: string;
};

/** Recompute contact holds after receipts, without changing rows or open recovery balances. */
export function projectContactBudgetPositions(
  rows: ContactBudgetLedgerRow[], receipts: ProjectedContactReceipt[],
): ContactBudgetPosition[] | null {
  const byMovement = new Map<string, ContactBudgetLedgerRow[]>();
  for (const row of rows) {
    if (!row.sourceMovementId) continue;
    const linked = byMovement.get(row.sourceMovementId) ?? [];
    linked.push(row);
    byMovement.set(row.sourceMovementId, linked);
  }
  const syntheticReceipts: ContactBudgetLedgerRow[] = [];
  const collectedByRecovery = new Map<string, { movementId: string; currency: string; amount: Decimal }>();
  for (const receipt of receipts) {
    const original = byMovement.get(receipt.movementId);
    if (!original) continue; // An unattributed legacy recovery has no contact hold to recalculate.
    const owners = new Set(original.map((row) => row.contactId));
    if (owners.size !== 1 || original.some((row) => row.currency !== receipt.currency)) return null;
    const credit = original.find((row) =>
      !row.reversal && !row.reversesEntryId && contactGross([row]).credit.gt(0));
    if (!credit) return null;
    const amount = new Decimal(receipt.amount);
    syntheticReceipts.push({
      contactId: credit.contactId, contact: credit.contact, currency: receipt.currency,
      amount: amount.negated(), kind: "receipt", sourceMovementId: null, sourceMovement: null,
      reversesEntryId: null, reversal: null,
    });
    if (credit.sourceMovement?.type !== "credit_expense") continue;
    const open = credit.sourceMovement.recoveries.find((recovery) =>
      recovery.id === receipt.recoveryId && recovery.currency === receipt.currency);
    if (!open || collectedByRecovery.has(receipt.recoveryId) || amount.gt(open.amount.toString())) return null;
    collectedByRecovery.set(receipt.recoveryId, { movementId: receipt.movementId, currency: receipt.currency, amount });
  }

  const updated = rows.map((row) => {
    if (!row.sourceMovement) return row;
    const recoveries = row.sourceMovement.recoveries.map((recovery) => {
      const receipt = collectedByRecovery.get(recovery.id);
      return receipt && receipt.movementId === row.sourceMovementId && receipt.currency === recovery.currency
        ? { ...recovery, amount: positive(new Decimal(recovery.amount.toString()).minus(receipt.amount)) }
        : recovery;
    });
    return { ...row, sourceMovement: { ...row.sourceMovement, recoveries } };
  });
  return contactBudgetPositions([...updated, ...syntheticReceipts]);
}

export function readContactBudgetLedger(db: PrismaClient | Prisma.TransactionClient, userId: string, through?: Date) {
  return db.contactLedgerEntry.findMany({
    where: { userId, ...(through ? { createdAt: { lte: through }, OR: [
      { sourceMovementId: null }, { sourceMovement: { occurredAt: { lte: through } } },
    ] } : {}) },
    select: {
      contactId: true,
      contact: { select: { name: true } },
      currency: true,
      amount: true,
      kind: true,
      sourceMovementId: true,
      reversesEntryId: true,
      reversal: { select: { id: true } },
      sourceMovement: { select: {
        source: true, type: true,
        recoveries: { where: { userId, status: "open" }, select: { id: true, amount: true, currency: true } },
      } },
    },
  });
}

/** Wealth positions reuse contact-workspace classification and legacy lineage rules. */
export async function getContactWealthPositions(db: PrismaClient | Prisma.TransactionClient, userId: string, through?: Date) {
  const [ledgerEntries, legacyMovements] = await Promise.all([
    readContactBudgetLedger(db, userId, through),
    db.movement.findMany({
      where: { userId, aRecuperar: { gt: 0 }, contactLedgerEntries: { none: {} }, ...(through ? { occurredAt: { lte: through } } : {}) },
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
    contactBudgetByPerson: contactBudgetPositions(ledgerEntries),
  };
}
