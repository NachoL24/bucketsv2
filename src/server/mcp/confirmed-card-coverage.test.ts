import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { readConfirmedCardCoverage } from "./confirmed-card-coverage";

const now = new Date("2026-12-04T15:00:00Z");
const occurredAt = new Date("2026-11-30T15:00:00Z");
const creditCard = { id: "card", userId: "owner", type: "credit_card", currency: "ARS", archivedAt: null };
const movement = { id: "charge", type: "credit_expense", occurredAt, amountTo: "100000", currencyTo: "ARS", accountTo: creditCard };
const open = { id: "recovery", amount: "100000", currency: "ARS", movement };
const row = { recoveryId: "recovery", amount: "100000", receivedBy: "2027-01-07", statementDueOn: "2027-01-08" };
const payment = { id: "payment", occurredAt: now, type: "credit_payment", accountFromId: "cash", amountFrom: "100000",
  accountToId: "card", amountTo: "100000" };
function db(recoveries: unknown[], movements: unknown[]) {
  return {
    recovery: { findMany: vi.fn().mockResolvedValue(recoveries) },
    movement: { findMany: vi.fn().mockResolvedValue(movements) },
  } as unknown as Prisma.TransactionClient;
}
const read = (recoveries: unknown[], movements: unknown[], confirmations: Parameters<typeof readConfirmedCardCoverage>[2] = [row]) =>
  readConfirmedCardCoverage(db(recoveries, movements), "owner", confirmations, now);

describe("confirmed third-party coverage of a card charge", () => {
  it("never treats a paid charge or settled recovery as new cash", async () => {
    expect((await read([open], [])).cards).toEqual([{ cardId: "card", amount: "100000" }]);
    expect((await read([open], [payment])).cards).toEqual([]);
    expect((await read([], [])).cards).toEqual([]);
  });

  it("caps partial confirmations and partial payments, and rejects late or wrong-currency evidence", async () => {
    expect((await read([open], [{ ...payment, amountTo: "50000" }], [{ ...row, amount: "70000" }])).cards)
      .toEqual([{ cardId: "card", amount: "50000" }]);
    expect((await read([open], [], [{ ...row, receivedBy: "2027-01-08" }])).cards).toEqual([]);
    expect((await read([open], [], [{ ...row, receivedBy: "2026-12-03" }])).cards).toEqual([]);
    expect((await read([{ ...open, currency: "USD" }], [])).cards).toEqual([]);
    await expect(read([open], [], [row, row])).rejects.toThrow(/dos veces/);
  });

  it("only exempts the portion verified against a statement closed before this charge", async () => {
    const evidence = { paymentMovementId: "payment", amountApplied: "75000", statementClosedOn: "2026-11-29" };
    expect((await read([open], [payment], [{ ...row, priorStatementPayments: [evidence] }])).cards)
      .toEqual([{ cardId: "card", amount: "75000" }]);
    expect((await read([open], [payment], [{ ...row, priorStatementPayments: [{ ...evidence, statementClosedOn: "2026-11-30" }] }])).cards)
      .toEqual([]);
  });
});
it("uses the stored charge deadline and prior statement allocation without re-entering dates", async () => {
  const purchase = { ...open, movement: { ...movement, cardStatementEntry: { kind: "charge",
    statement: { accountId: "card", closedOn: new Date("2026-12-30"), dueOn: new Date("2027-01-08") } } } };
  const prior = { ...payment, cardStatementEntry: { kind: "payment", amountApplied: "100000",
    statement: { accountId: "card", closedOn: new Date("2026-11-26") } } };
  const input = { ...row, statementDueOn: undefined };
  expect((await read([purchase], [prior], [input])).cards).toEqual([{ cardId: "card", amount: "100000" }]);
  expect((await read([purchase], [prior], [{ ...input, statementDueOn: "2027-01-10" }])).cards).toEqual([]);
  expect((await read([open], [prior], [input])).cards).toEqual([]);
});

it("keeps exact ledger lineage for the amount actually eligible on a charge", async () => {
  const ledgerCredit = { contactId: "roommate", amount: "40000", currency: "ARS", kind: "expense_credit" };
  const purchase = { ...open, movement: { ...movement, source: "mcp", contactLedgerEntries: [
    ledgerCredit, { ...ledgerCredit, contactId: "different-currency", currency: "USD" },
  ] } };
  expect((await read([purchase], [{ ...payment, amountTo: "50000" }])).cards).toEqual([{
    cardId: "card", amount: "50000", contactCredit: { contactId: "roommate", amount: "40000" },
  }]);
  const ambiguous = { ...purchase, movement: { ...purchase.movement, contactLedgerEntries: [
    ledgerCredit, { ...ledgerCredit, contactId: "other" },
  ] } };
  expect(await read([ambiguous], [])).toEqual({
    cards: [], decisions: [{ recoveryId: "recovery", status: "ambiguous_contact_credit_for_card_coverage" }],
  });
});
