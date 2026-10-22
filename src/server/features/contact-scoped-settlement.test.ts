import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { createCreditCard } from "@/server/services/credit-cards";
import { getOverview } from "@/server/services/overview";
import { contactWorkspace, settleContact, reverseContactSettlement } from "./contact-settlements";

beforeEach(resetDb);
async function fixture() {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "x" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Synthetic Galicia", currency: "ARS", type: "bank" } });
  await db.account.create({ data: { userId: user.id, name: "Untouched", currency: "ARS", type: "bank" } });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Supermercado", currency: "ARS" } });
  const contact = await db.contact.create({ data: { userId: user.id, name: "Synthetic Cami", normalizedName: "synthetic cami" } });
  const card = await createCreditCard(db, user.id, { name: "Synthetic Visa", currency: "ARS" });
  await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: "1000000" });
  // Same eleven outstanding principals and cash/card mix as the observed case.
  const rows = [[2200, false], [4080, true], [3200, false], [2320, false], [1400, false], [3200, false], [21500, false], [1500, true], [5850, true], [4480, false], [7250, false]] as const;
  for (const [principal, onCard] of rows) await createMovement(db, user.id, {
    ...(onCard ? { type: "credit_expense" as const, accountToId: card.account.id, amountTo: String(principal * 2) }
      : { type: "expense" as const, accountFromId: bank.id, amountFrom: String(principal * 2) }),
    bucketId: bucket.id, bucketAmount: String(principal), sharedWith: contact.name, description: `Synthetic ${principal}`,
  });
  await createMovement(db, user.id, { type: "contact_expense", contactId: contact.id, bucketId: bucket.id, amount: "10644", bucketAmount: "6386.40", description: "Synthetic verdulería" });
  await db.contactLedgerEntry.createMany({ data: [
    { amount: "18000", description: "Sanguches" }, { amount: "18000", description: "Sanguches" },
    { amount: "-18000", description: "Cancelo sanguche" }, { amount: "-18000", description: null },
  ].map((entry) => ({ ...entry, userId: user.id, contactId: contact.id, currency: "ARS" as const })) });
  await db.bucketPeriod.create({ data: { bucketId: card.paymentBucket.id, periodStart: new Date("2026-10-01"), allocated: "19709.9526", sourceCurrency: "ARS" } });
  const workspace = () => contactWorkspace(db, user.id, contact.id);
  const selection = (await workspace()).detail!.selection!;
  const scope = { recoveries: selection.recoveries.map(({ id, amount }) => ({ id, amount })), debts: selection.debts.map(({ id, amount }) => ({ id, amount })) };
  const input = { contactId: contact.id, accountId: bank.id, currency: "ARS" as const, direction: "receive" as const, amount: "50593.60", reason: "Synthetic scoped receipt", netMutual: true as const, clientMutationId: randomUUID(), scope };
  return { user, bank, bucket, contact, card, workspace, input };
}

describe("explicit contact settlement scope", () => {
  it("settles only selected obligations, preserving ambiguous manual history, accounts, budgets and card coverage", async () => {
    const f = await fixture();
    expect((await f.workspace()).contacts[0].balances[0]).toMatchObject({ credit: "92980", debt: "42386.4", net: "50593.6" });
    expect(f.input.scope.recoveries).toHaveLength(11);
    const originals = await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } });
    const before = await getOverview(db, f.user.id);
    const [a, b] = await Promise.all([settleContact(db, f.user.id, f.input), settleContact(db, f.user.id, { ...f.input, scope: { ...f.input.scope, recoveries: [...f.input.scope.recoveries].reverse() } })]);
    expect(a).toEqual(b);
    expect(await db.contactSettlement.count()).toBe(1);
    const after = await getOverview(db, f.user.id);
    for (const account of before.accounts) {
      const current = after.accounts.find((row) => row.id === account.id)!;
      if (account.id === f.bank.id) expect(Number(current.balance) - Number(account.balance)).toBeCloseTo(50593.6);
      else expect(current).toEqual(account);
    }
    const result = await f.workspace();
    expect(result.contacts[0].balances[0]).toMatchObject({ credit: "36000", debt: "36000", net: "0" });
    expect(result.detail!.selection).toMatchObject({ debts: [], recoveries: [] });
    const receipt = await db.contactSettlement.findUniqueOrThrow({ where: { id: a.id } });
    expect(receipt.detail).toMatchObject({ offset: "6386.4", debts: f.input.scope.debts });
    const recoveries = await db.recovery.findMany();
    expect(recoveries.filter((r) => r.settlementKind === "cash").reduce((s, r) => s + Number(r.amount), 0)).toBeCloseTo(50593.6);
    expect(recoveries.filter((r) => r.settlementKind === "netting").reduce((s, r) => s + Number(r.amount), 0)).toBeCloseTo(6386.4);
    expect(await db.movement.count({ where: { source: "contact_settlement", type: "income" } })).toBe(0);
    expect(after.buckets.find((b) => b.id === f.bucket.id)).toEqual(before.buckets.find((b) => b.id === f.bucket.id));
    expect(Number(after.buckets.find((b) => b.id === f.card.paymentBucket.id)!.available) - Number(before.buckets.find((b) => b.id === f.card.paymentBucket.id)!.available)).toBeCloseTo(3150.0474);
    expect(after.reconciliation.every((r) => r.isReconciled)).toBe(true);
    expect(await db.contactLedgerEntry.findMany({ where: { id: { in: originals.map((e) => e.id) } }, orderBy: { sequence: "asc" } })).toEqual(originals);
    await expect(settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID() })).rejects.toThrow("selección de recuperos");
  });

  it("supports pure offset, partial cash and reversal without consuming debt twice", async () => {
    const f = await fixture();
    const before = await getOverview(db, f.user.id);
    const offset = await settleContact(db, f.user.id, { ...f.input, direction: "offset", amount: undefined, accountId: undefined });
    expect((await getOverview(db, f.user.id)).accounts).toEqual(before.accounts);
    expect((await getOverview(db, f.user.id)).buckets).toEqual(before.buckets);
    expect((await f.workspace()).detail!.selection!.debts).toEqual([]);
    const remaining = (await f.workspace()).detail!.selection!.recoveries.map(({ id, amount }) => ({ id, amount }));
    await expect(settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID(), scope: { ...f.input.scope, recoveries: remaining } })).rejects.toThrow("deuda seleccionada");
    const paid = await settleContact(db, f.user.id, { ...f.input, amount: "1000", clientMutationId: randomUUID(), scope: { recoveries: remaining, debts: [] } });
    expect((await f.workspace()).contacts[0].balances[0].net).toBe("49593.6");
    await reverseContactSettlement(db, f.user.id, { id: paid.id, reason: "Refund", clientMutationId: randomUUID() });
    await reverseContactSettlement(db, f.user.id, { id: offset.id, reason: "Undo selected offset", clientMutationId: randomUUID() });
    expect((await f.workspace()).detail!.selection!.debts).toEqual(expect.arrayContaining([expect.objectContaining(f.input.scope.debts[0])]));
    expect((await f.workspace()).contacts[0].balances[0]).toMatchObject({ credit: "92980", debt: "42386.4", net: "50593.6" });
  });

  it("rejects foreign, duplicate, stale, manual and inconsistent selections atomically", async () => {
    const f = await fixture();
    const foreign = await fixture();
    const before = await getOverview(db, f.user.id);
    const manual = await db.contactLedgerEntry.findFirstOrThrow({ where: { kind: "adjustment", amount: "-18000" } });
    const badScopes = [
      { ...f.input.scope, recoveries: foreign.input.scope.recoveries },
      { ...f.input.scope, debts: foreign.input.scope.debts },
      { ...f.input.scope, recoveries: [...f.input.scope.recoveries, f.input.scope.recoveries[0]] },
      { ...f.input.scope, recoveries: [{ id: randomUUID(), amount: "56980" }] },
      { ...f.input.scope, recoveries: [{ ...f.input.scope.recoveries[0], amount: "1" }] },
      { ...f.input.scope, debts: [{ id: manual.id, amount: "18000" }] },
      { ...f.input.scope, debts: [{ ...f.input.scope.debts[0], amount: "1" }] },
      { ...f.input.scope, recoveries: [f.input.scope.recoveries.find((r) => r.amount === "1400")!] },
    ];
    for (const scope of badScopes) await expect(settleContact(db, f.user.id, { ...f.input, scope })).rejects.toThrow();
    await expect(settleContact(db, randomUUID(), f.input)).rejects.toThrow();
    await expect(settleContact(db, f.user.id, { ...f.input, currency: "USD" })).rejects.toThrow();
    await expect(settleContact(db, f.user.id, { ...f.input, direction: "pay" })).rejects.toThrow();
    await expect(settleContact(db, f.user.id, { ...f.input, amount: "50594" })).rejects.toThrow();
    expect(await db.contactSettlement.count()).toBe(0);
    expect(await getOverview(db, f.user.id)).toEqual(before);
  });

  it("leaves unselected recoveries open when only one expense is chosen", async () => {
    const f = await fixture();
    const selected = f.input.scope.recoveries.find((r) => r.amount === "7250")!;
    const unselectedIds = f.input.scope.recoveries.filter((r) => r.id !== selected.id).map((r) => r.id);
    const untouched = await db.recovery.findMany({ where: { id: { in: unselectedIds } }, orderBy: { id: "asc" } });
    await settleContact(db, f.user.id, { ...f.input, amount: "863.60", scope: { ...f.input.scope, recoveries: [selected] } });
    expect(await db.recovery.findMany({ where: { id: { in: unselectedIds } }, orderBy: { id: "asc" } })).toEqual(untouched);
    expect((await f.workspace()).detail!.selection!.recoveries).toHaveLength(10);
    expect((await f.workspace()).detail!.selection!.debts).toHaveLength(0);
    expect((await f.workspace()).contacts[0].balances[0]).toMatchObject({ credit: "85730", debt: "36000", net: "49730" });
  });

  it("serializes distinct concurrent receipts and refuses debt attribution after an unscoped offset", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([settleContact(db, f.user.id, f.input), settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID() })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.contactSettlement.count()).toBe(1);
    const completed = await db.contactSettlement.findFirstOrThrow();
    await reverseContactSettlement(db, f.user.id, { id: completed.id, reason: "Refund", clientMutationId: randomUUID() });
    await settleContact(db, f.user.id, { ...f.input, scope: undefined, direction: "offset", amount: undefined, accountId: undefined, clientMutationId: randomUUID() });
    expect((await f.workspace()).detail!.selection!.blockedCurrencies).toContain("ARS");
    const remaining = (await f.workspace()).detail!.selection!.recoveries.map(({ id, amount }) => ({ id, amount }));
    await expect(settleContact(db, f.user.id, { ...f.input, clientMutationId: randomUUID(), scope: { ...f.input.scope, recoveries: remaining } })).rejects.toThrow("sin asignación");
  });
});
