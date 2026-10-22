import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { createCreditCard } from "@/server/services/credit-cards";
import { contactGross } from "@/server/services/contact-wealth";
import { getOverview } from "@/server/services/overview";
import { contactWorkspace, settleContact, reverseContactSettlement } from "./contact-settlements";

beforeEach(resetDb);
async function fixture() {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "x" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Synthetic Galicia", currency: "ARS", type: "bank" } });
  const other = await db.account.create({ data: { userId: user.id, name: "Untouched", currency: "ARS", type: "bank" } });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Supermercado", currency: "ARS" } });
  const contact = await db.contact.create({ data: { userId: user.id, name: "Synthetic Cami", normalizedName: "synthetic cami" } });
  const card = await createCreditCard(db, user.id, { name: "Synthetic Visa", currency: "ARS" });
  await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: "1000000" });
  // Pre-kind ledger: the historical receipt came through MCP, not source=recovery.
  const historical = await db.movement.create({ data: {
    userId: user.id, type: "expense", source: "mcp", occurredAt: new Date(),
    accountFromId: bank.id, amountFrom: "203404", currencyFrom: "ARS", aRecuperar: "203404", sharedWith: contact.name,
  } });
  const receipt = await db.movement.create({ data: {
    userId: user.id, type: "income", source: "mcp", occurredAt: new Date(),
    accountToId: bank.id, amountTo: "203404", currencyTo: "ARS",
  } });
  await db.recovery.create({ data: { userId: user.id, movementId: historical.id, amount: "203404", currency: "ARS", status: "settled", settlementKind: "cash", settlementMovementId: receipt.id } });
  await db.contactLedgerEntry.createMany({ data: [
    { userId: user.id, contactId: contact.id, currency: "ARS", amount: "203404", sourceMovementId: historical.id },
    { userId: user.id, contactId: contact.id, currency: "ARS", amount: "-203404", sourceMovementId: receipt.id },
  ] });
  await createMovement(db, user.id, {
    type: "credit_expense", accountToId: card.account.id, amountTo: "60000", bucketId: bucket.id,
    bucketAmount: "3020", sharedWith: contact.name,
  });
  await createMovement(db, user.id, {
    type: "contact_expense", contactId: contact.id, bucketId: bucket.id, amount: "10644", bucketAmount: "6386.40",
  });
  const input = { contactId: contact.id, accountId: bank.id, currency: "ARS" as const, direction: "receive" as const,
    amount: "50593.60", reason: "Synthetic net receipt", netMutual: true as const, clientMutationId: randomUUID() };
  const balances = async () => (await contactWorkspace(db, user.id, contact.id)).contacts[0].balances[0];
  return { user, bank, other, bucket, contact, card, input, balances };
}

describe("contact settlement with historical MCP receipts", () => {
  it("classifies history without rewriting it and records only actual net cash, with card funding", async () => {
    const f = await fixture();
    expect(await f.balances()).toEqual({ currency: "ARS", credit: "56980", debt: "6386.4", net: "50593.6" });
    const historicalEntries = await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } });
    const before = await getOverview(db, f.user.id);
    const [a, b] = await Promise.all([settleContact(db, f.user.id, f.input), settleContact(db, f.user.id, f.input)]);
    expect(a).toEqual(b);
    expect(await f.balances()).toEqual({ currency: "ARS", credit: "0", debt: "0", net: "0" });
    const after = await getOverview(db, f.user.id);
    for (const account of before.accounts) {
      const current = after.accounts.find((row) => row.id === account.id)!;
      if (account.id === f.bank.id) expect(Number(current.balance) - Number(account.balance)).toBeCloseTo(50593.6);
      else expect(current).toEqual(account);
    }
    const settlement = await db.contactSettlement.findUniqueOrThrow({ where: { id: a.id } });
    expect(settlement.amount.toString()).toBe("50593.6");
    expect(settlement.detail).toMatchObject({ offset: "6386.4", funding: [{ bucketId: f.card.paymentBucket.id, amount: "50593.6" }] });
    const recoveries = await db.recovery.findMany({ where: { movement: { accountToId: f.card.account.id } } });
    expect(recoveries.filter((r) => r.settlementKind === "netting").reduce((s, r) => s + Number(r.amount), 0)).toBe(6386.4);
    expect(recoveries.filter((r) => r.settlementKind === "cash").reduce((s, r) => s + Number(r.amount), 0)).toBe(50593.6);
    expect(recoveries.every((r) => r.status === "settled")).toBe(true);
    expect(await db.movement.count({ where: { userId: f.user.id, source: "contact_settlement", type: "income" } })).toBe(0);
    expect(await db.movement.count({ where: { userId: f.user.id, source: "recovery", type: "income" } })).toBe(1);
    expect(after.buckets.find((b) => b.id === f.card.paymentBucket.id)?.available).toBe("50593.6");
    expect(after.buckets.find((b) => b.id === f.bucket.id)).toEqual(before.buckets.find((b) => b.id === f.bucket.id));
    expect(after.toAssign).toEqual(before.toAssign);
    expect(after.reconciliation.every((r) => r.isReconciled)).toBe(true);
    expect(await db.contactLedgerEntry.findMany({ where: { id: { in: historicalEntries.map((e) => e.id) } }, orderBy: { sequence: "asc" } })).toEqual(historicalEntries);
    await expect(settleContact(db, f.user.id, { ...f.input, amount: "1" })).rejects.toThrow("otra liquidación");
    await expect(settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID() })).rejects.toThrow("saldo neto");
  });

  it("supports pure netting and later partial cash without fictitious income or duplicate reserves", async () => {
    const f = await fixture();
    const before = await getOverview(db, f.user.id);
    await settleContact(db, f.user.id, { ...f.input, direction: "offset", amount: undefined, accountId: undefined });
    expect(await f.balances()).toMatchObject({ credit: "50593.6", debt: "0", net: "50593.6" });
    const offset = await getOverview(db, f.user.id);
    expect(offset.accounts).toEqual(before.accounts);
    expect(offset.buckets).toEqual(before.buckets);
    const partial = { ...f.input, amount: "10000", clientMutationId: randomUUID() };
    await settleContact(db, f.user.id, partial);
    expect(await f.balances()).toMatchObject({ credit: "40593.6", debt: "0", net: "40593.6" });
    const result = await settleContact(db, f.user.id, { ...f.input, amount: "40593.60", clientMutationId: randomUUID() });
    expect(await f.balances()).toMatchObject({ net: "0" });
    await reverseContactSettlement(db, f.user.id, { id: result.id, reason: "Synthetic refund", clientMutationId: randomUUID() });
    expect(await f.balances()).toMatchObject({ credit: "40593.6", debt: "0", net: "40593.6" });
    expect((await getOverview(db, f.user.id)).buckets.find((b) => b.id === f.card.paymentBucket.id)?.available).toBe("10000");
  });
});


describe("settlement classification and safety boundaries", () => {
  it("reproduces the unresolved legacy manual-history ambiguity without changing history", async () => {
    const f = await fixture();
    // Faithful unlinked legacy shape observed in the contact UI: all four rows
    // have kind=adjustment, no movement, settlement, or reversal relationship.
    await db.contactLedgerEntry.createMany({ data: [
      { amount: "18000", description: "Sanguches" },
      { amount: "18000", description: "Sanguches" },
      { amount: "-18000", description: "Cancelo sanguche" },
      { amount: "-18000", description: null },
    ].map((entry) => ({ ...entry, userId: f.user.id, contactId: f.contact.id, currency: "ARS" as const })) });
    const history = await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } });
    // Characterization of the blocker, not the desired settlement behavior.
    // Without audited lineage these negatives have the same stored shape as
    // legitimate manual payables; neither descriptions nor equal amounts prove reversal.
    expect(await f.balances()).toEqual({ currency: "ARS", credit: "92980", debt: "42386.4", net: "50593.6" });
    const open = await db.recovery.findMany({ where: { userId: f.user.id, status: "open" } });
    expect(open.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(56980);
    expect(await db.contactSettlement.count()).toBe(0);
    expect(await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } })).toEqual(history);
  });

  it("preserves legitimate reciprocal manual obligations even when their net is zero", () => {
    const totals = contactGross([
      { amount: "18000", kind: "adjustment" },
      { amount: "-18000", kind: "adjustment" },
    ]);
    expect(totals.credit.toString()).toBe("18000");
    expect(totals.debt.toString()).toBe("18000");
    expect(totals.net.toString()).toBe("0");
  });

  it("keeps manual debts and explicit kinds distinct from historical receipts", () => {
    const totals = contactGross([
      { amount: "100", kind: "adjustment" },
      { amount: "-20", kind: "adjustment", sourceMovement: { type: "income", source: "mcp" } },
      { amount: "-30", kind: "adjustment" },
      { amount: "-10", kind: "adjustment", sourceMovement: { type: "contact_expense", source: "web" } },
      { amount: "5", kind: "payment" },
      { amount: "-15", kind: "credit_adjustment" },
    ]);
    expect(totals.credit.toString()).toBe("65");
    expect(totals.debt.toString()).toBe("35");
    expect(totals.net.toString()).toBe("30");
  });

  it("rejects concurrent distinct full receipts without over-collecting", async () => {
    const f = await fixture();
    const outcomes = await Promise.allSettled([
      settleContact(db, f.user.id, f.input),
      settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID() }),
    ]);
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.contactSettlement.count()).toBe(1);
    expect(await f.balances()).toMatchObject({ net: "0" });
  });

  it("does not double-fund an already covered card", async () => {
    const f = await fixture();
    await db.bucketPeriod.create({ data: { bucketId: f.card.paymentBucket.id, periodStart: new Date("2026-10-01"), allocated: "60000", sourceCurrency: "ARS" } });
    const before = await getOverview(db, f.user.id);
    const result = await settleContact(db, f.user.id, f.input);
    const after = await getOverview(db, f.user.id);
    expect(after.buckets.find((b) => b.id === f.card.paymentBucket.id)?.available).toBe("60000");
    expect((await db.contactSettlement.findUniqueOrThrow({ where: { id: result.id } })).detail).toMatchObject({ funding: [], offset: "6386.4" });
    expect(Number(after.toAssign.find((r) => r.currency === "ARS")!.amount) - Number(before.toAssign.find((r) => r.currency === "ARS")!.amount)).toBeCloseTo(50593.6);
    expect(await f.balances()).toMatchObject({ net: "0" });
  });
});
