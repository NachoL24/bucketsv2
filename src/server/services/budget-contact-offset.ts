import Decimal from "decimal.js";
import type { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import type { AgreedContactOffset } from "../features/contact-offset-contract";
import { contactGross } from "./contact-wealth";

type LedgerRow = {
  sequence: bigint;
  amount: { toString(): string };
  kind: string;
  sourceMovementId: string | null;
  reversal: { id: string } | null;
  sourceMovement: { source: string; type: string; recoveries: { id: string }[] } | null;
};

const invalidSelection = () => new TRPCError({
  code: "BAD_REQUEST", message: "Seleccioná gastos pagados por ese contacto, de la misma moneda y sin reversión.",
});
const positive = (value: Decimal) => Decimal.max(0, value);

export function previewAgreedContactOffset(input: AgreedContactOffset, rows: LedgerRow[]) {
  const ids = new Set(input.payableMovementIds);
  if (!ids.size || ids.size !== input.payableMovementIds.length) throw invalidSelection();
  const matched = rows.filter((row) => row.sourceMovementId && ids.has(row.sourceMovementId) &&
    row.sourceMovement?.type === "contact_expense" && row.kind === "expense_debt" && !row.reversal &&
    new Decimal(row.amount.toString()).isNegative());
  if (matched.length !== ids.size || new Set(matched.map((row) => row.sourceMovementId)).size !== ids.size) {
    throw invalidSelection();
  }
  const gross = contactGross(rows);
  const first = matched.reduce((seq, row) => row.sequence < seq ? row.sequence : seq, matched[0]!.sequence);
  const selectedPayables = contactGross(matched).debt;
  // An unallocated payment/offset after the first selected purchase could have
  // already covered it. Attribute such reductions here first so we never free a hold twice.
  const laterReductions = rows.filter((row) => row.sequence > first)
    .reduce((total, row) => total.plus(positive(contactGross([row]).debt.negated())), new Decimal(0));
  // Keep open card recoveries out of the pool, including amounts that could
  // already back a card hold. Credit and cash collections remain separate.
  const excludedCardCredit = rows
    .filter((row) => row.sourceMovement?.type === "credit_expense" && row.sourceMovement.recoveries.length > 0)
    .reduce((total, row) => total.plus(positive(contactGross([row]).credit)), new Decimal(0));
  const availableCredit = positive(gross.credit.minus(excludedCardCredit));
  const released = Decimal.min(input.amount, availableCredit, positive(gross.debt),
    positive(selectedPayables.minus(laterReductions)));
  return {
    contactId: input.contactId,
    currency: input.currency,
    requested: input.amount,
    selectedPayables: selectedPayables.toString(),
    payableBefore: positive(gross.debt).toString(),
    released: released.toString(),
    payableAfter: positive(gross.debt).minus(released).toString(),
    creditAfter: gross.credit.minus(released).toString(),
  };
}

export type ContactOffsetPreview = ReturnType<typeof previewAgreedContactOffset>;

export async function readAgreedContactOffset(tx: Prisma.TransactionClient, userId: string, input: AgreedContactOffset) {
  const rows = await tx.contactLedgerEntry.findMany({
    where: { userId, contactId: input.contactId, currency: input.currency, contact: { archivedAt: null } },
    select: {
      sequence: true, amount: true, kind: true, sourceMovementId: true, reversal: { select: { id: true } },
      sourceMovement: { select: { source: true, type: true,
        recoveries: { where: { status: "open" }, select: { id: true }, take: 1 } } },
    },
  });
  return previewAgreedContactOffset(input, rows);
}
