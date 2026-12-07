import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import type { AgreedContactOffset } from "../features/contact-offset-contract";
import { contactGross, excludedOpenCardCredit } from "./contact-wealth";

type LedgerRow = {
  sequence: bigint;
  amount: { toString(): string };
  kind: string;
  sourceMovementId: string | null;
  reversal: { id: string } | null;
  reversesEntryId: string | null;
  sourceMovement: { source: string; type: string; recoveries: { id: string; amount: { toString(): string } }[] } | null;
};

const invalidSelection = () => new TRPCError({
  code: "BAD_REQUEST", message: "Seleccioná gastos pagados por ese contacto, de la misma moneda y sin reversión.",
});
const positive = (value: Decimal) => Decimal.max(0, value);

export function previewAgreedContactOffset(input: AgreedContactOffset, rows: LedgerRow[]) {
  const ids = new Set(input.payableMovementIds);
  if (!ids.size || ids.size !== input.payableMovementIds.length) throw invalidSelection();
  const activeRows = rows.filter((row) => !row.reversal && !row.reversesEntryId);
  const matched = activeRows.filter((row) => row.sourceMovementId && ids.has(row.sourceMovementId) &&
    row.sourceMovement?.type === "contact_expense" && (row.kind === "expense_debt" || row.kind === "adjustment") &&
    contactGross([row]).debt.gt(0));
  if (matched.length !== ids.size || new Set(matched.map((row) => row.sourceMovementId)).size !== ids.size) {
    throw invalidSelection();
  }
  const gross = contactGross(rows);
  const first = matched.reduce((seq, row) => row.sequence < seq ? row.sequence : seq, matched[0]!.sequence);
  const selectedPayables = contactGross(matched).debt;
  // An unallocated payment/offset after the first selected purchase could have
  // already covered it. Attribute such reductions here first so we never free a hold twice.
  const laterReductions = activeRows.filter((row) => row.sequence > first)
    .reduce((total, row) => total.plus(positive(contactGross([row]).debt.negated())), new Decimal(0));
  // Keep open card recoveries out of the pool, including amounts that could
  // already back a card hold. Credit and cash collections remain separate.
  const excludedCardCredit = excludedOpenCardCredit(activeRows, input.currency);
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

function readContactOffsetRows(tx: Prisma.TransactionClient, userId: string, input: AgreedContactOffset) {
  return tx.contactLedgerEntry.findMany({
    where: { userId, contactId: input.contactId, currency: input.currency, contact: { archivedAt: null } },
    select: {
      id: true, sequence: true, amount: true, kind: true, sourceMovementId: true, reversesEntryId: true, reversal: { select: { id: true } },
      sourceMovement: { select: { source: true, type: true,
        recoveries: { where: { userId, currency: input.currency, status: "open" }, select: { id: true, amount: true } } } },
    },
  });
}

export async function readAgreedContactOffset(tx: Prisma.TransactionClient, userId: string, input: AgreedContactOffset) {
  return previewAgreedContactOffset(input, await readContactOffsetRows(tx, userId, input));
}

export async function readAgreedContactOffsetSnapshot(tx: Prisma.TransactionClient, userId: string, input: AgreedContactOffset) {
  const rows = await readContactOffsetRows(tx, userId, input);
  const preview = previewAgreedContactOffset(input, rows);
  // Hash exactly the scoped ledger and open recoveries read by the calculation.
  // Canonical order avoids invalidating a preview merely because a query reordered rows.
  const history = [...rows].sort((a, b) => a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0)
    .map((row) => [
      row.id, row.sequence.toString(), row.amount.toString(), row.kind, row.sourceMovementId,
      row.reversesEntryId, row.reversal?.id ?? null,
      row.sourceMovement ? [row.sourceMovement.source, row.sourceMovement.type,
        [...row.sourceMovement.recoveries].sort((a, b) => a.id.localeCompare(b.id))
          .map((recovery) => [recovery.id, recovery.amount.toString()])] : null,
    ]);
  const historyFingerprint = createHash("sha256").update(JSON.stringify(history)).digest("hex");
  return { preview, historyFingerprint };
}
