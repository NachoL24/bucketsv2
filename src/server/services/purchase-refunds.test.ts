import { cancelRecovery } from "./recovery-cancellation";
import { previewPaymentCorrection } from "./payment-method-correction";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { createPurchaseRefund, listPurchaseRefunds } from "./purchase-refunds";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { handleToolCall, toolDefinitions } from "@/server/mcp/tools";
import { contactWorkspace, settleContact, reverseContactSettlement } from "@/server/features/contact-settlements";
import { financialReports } from "@/server/features/reports";
import { searchMovements } from "@/server/features/history";

beforeEach(resetDb);
const date = "2026-11-10T12:00:00-03:00";
async function fixture(cardPurchase = true, currency: "ARS" | "USD" = "ARS") {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.example`, passwordHash: "test", timezone: "America/Argentina/Buenos_Aires" } });
  const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } }));
  const bank = await api.account.create({ name: "Bank", type: "bank", currency });
  const { account: card, paymentBucket } = await api.account.createCreditCard({ name: "Card", currency });
  const category = await api.bucket.create({ name: "Category", currency });
  await api.movement.create({ type: "income", accountToId: bank.id, amountTo: "200000", occurredAt: "2026-11-01T12:00:00Z" });
  await api.bucket.fund({ bucketId: category.id, amount: "80904" });
  const purchase = await api.movement.create({
    ...(cardPurchase ? { type: "credit_expense" as const, accountToId: card.id, amountTo: "100904" }
      : { type: "expense" as const, accountFromId: bank.id, amountFrom: "100904" }),
    bucketId: category.id, bucketAmount: "80904", sharedWith: "Contact", occurredAt: "2026-11-02T12:00:00Z",
  });
  const recovery = (await api.recovery.list())[0];
  const contact = await db.contact.findFirstOrThrow({ where: { userId: user.id } });
  const input = () => ({ purchaseId: purchase.id, amount: "5999", contactAmount: "2999.5", occurredAt: date, description: "Returned item", clientMutationId: randomUUID() });
  return { user, api, bank, card, category, paymentBucket, purchase, recovery, contact, input };
}

describe("purchase refunds", () => {
  it.each(["tRPC", "MCP"])("%s preserves partial receipts and applies the item's explicit split", async (via) => {
    const f = await fixture();
    const receipt = await f.api.recovery.settle({ recoveryId: f.recovery.id, amount: "3720.7", accountToId: f.bank.id, clientMutationId: randomUUID() });
    const before = await f.api.overview.get();
    const input = f.input();
    const r = via === "MCP" ? await handleToolCall(db, f.user.id, "refund_purchase", input, ["buckets:write"]) : await f.api.movement.refund(input);
    expect(r).toMatchObject({ amount: "5999", ownAmount: "2999.5", contactAmount: "2999.5", recoveryReduction: "2999.5", contactCredit: "0", budgetPolicy: "unchanged" });
    expect((await accountBalanceFor(db, f.card.id)).toString()).toBe("94905");
    expect((await f.api.recovery.list())[0].amount.toString()).toBe("13279.8");
    expect(await db.movement.findUnique({ where: { id: receipt.settlementMovementId } })).toMatchObject({ amountTo: expect.anything(), source: "recovery" });
    const after = await f.api.overview.get();
    expect(after.toAssign).toEqual(before.toAssign);
    expect(after.buckets).toEqual(before.buckets);
    expect(after.accounts.find((a) => a.id === f.bank.id)).toEqual(before.accounts.find((a) => a.id === f.bank.id));
    const contact = (await contactWorkspace(db, f.user.id)).contacts[0];
    expect(contact.balances.find((b) => b.currency === "ARS")?.net).toBe("13279.8");
    expect(await createPurchaseRefund(db, f.user.id, input)).toEqual(r);
    expect((await listPurchaseRefunds(db, f.user.id, f.purchase.id)).refunds).toHaveLength(1);
  });
  it("credits a cash purchase without calling the refund earned income", async () => {
    const f = await fixture(false);
    await createPurchaseRefund(db, f.user.id, f.input());
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("105095");
    const reports = await financialReports(db, f.user.id, { start: "2026-11-01", end: "2026-11-30" });
    expect(JSON.stringify(reports)).toContain("77904.5");
    const history = await searchMovements(db, f.user.id, { financialFlow: "expense", currency: "ARS" });
    expect(JSON.stringify(history)).toContain("-2999.5");
  });
  it("records a credit owed back when the contact already paid, never a negative gross receivable", async () => {
    const f = await fixture();
    await f.api.recovery.settle({ recoveryId: f.recovery.id, amount: "19000", accountToId: f.bank.id, clientMutationId: randomUUID() });
    expect(await createPurchaseRefund(db, f.user.id, f.input())).toMatchObject({ recoveryReduction: "1000", contactCredit: "1999.5" });
    expect(await f.api.recovery.list()).toHaveLength(0);
    const balances = (await contactWorkspace(db, f.user.id)).contacts[0].balances[0];
    expect(balances).toMatchObject({ credit: "0", debt: "1999.5", net: "-1999.5" });
  });
  it("allows card credit after payment without creating cash or withdrawing non-existent reserve", async () => {
    const f = await fixture();
    await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "20000" });
    await f.api.movement.create({ type: "credit_payment", accountFromId: f.bank.id, accountToId: f.card.id, amount: "100904" });
    const before = await f.api.overview.get();
    await createPurchaseRefund(db, f.user.id, f.input());
    expect((await accountBalanceFor(db, f.card.id)).toString()).toBe("-5999");
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("0");
    expect((await f.api.overview.get()).toAssign).toEqual(before.toAssign);
    await expect(f.api.bucket.paymentWithdrawExcess({ bucketId: f.paymentBucket.id, amount: "1" })).rejects.toThrow("No hay excedente");
  });
  it("keeps USD nominal and never depends on a reference FX rate", async () => {
    const f = await fixture(true, "USD");
    expect(await createPurchaseRefund(db, f.user.id, f.input())).toMatchObject({ currency: "USD" });
    expect((await accountBalanceFor(db, f.card.id)).toString()).toBe("94905");
  });
  it("serializes retries and rejects reuse with changed inputs", async () => {
    const f = await fixture(); const input = f.input();
    const [a, b] = await Promise.all([createPurchaseRefund(db, f.user.id, input), createPurchaseRefund(db, f.user.id, input)]);
    expect(a).toEqual(b);
    await expect(createPurchaseRefund(db, f.user.id, { ...input, amount: "6000" })).rejects.toThrow("clave");
  });
  it("serializes different keys against cumulative total and own/contact limits", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([1, 2].map(() => createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "60000", contactAmount: "10000" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "11000", contactAmount: "11000" })).rejects.toThrow("contacto");
    await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "31000", contactAmount: "0" })).rejects.toThrow("propio");
  });
  it("rejects excessive precision, invalid amounts and date before purchase without writes", async () => {
    const f = await fixture();
    for (const amount of ["0", "-1", "0.00001", "100000000000000", "NaN"]) {
      await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), amount })).rejects.toThrow();
    }
    await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), occurredAt: "2026-10-01T12:00:00Z" })).rejects.toThrow("preceder");
    expect((await listPurchaseRefunds(db, f.user.id, f.purchase.id)).refunds).toHaveLength(0);
  });
  it("isolates users, rejects contact-paid expenses and protects refunds/originals from deletion", async () => {
    const f = await fixture(); const other = await fixture();
    await expect(createPurchaseRefund(db, other.user.id, f.input())).rejects.toThrow("no encontrada");
    await expect(listPurchaseRefunds(db, other.user.id, f.purchase.id)).rejects.toThrow("no encontrada");
    const contactPaid = await f.api.movement.create({ type: "contact_expense", contactId: f.contact.id, bucketId: f.category.id, amount: "10", bucketAmount: "5" });
    await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), purchaseId: contactPaid.id })).rejects.toThrow("pagadas por vos");
    const r = await createPurchaseRefund(db, f.user.id, f.input());
    await expect(f.api.movement.delete({ id: r.movementId })).rejects.toThrow("auditoría");
    await expect(f.api.movement.delete({ id: f.purchase.id })).rejects.toThrow("auditoría");
  });
  it("blocks reversing a settlement after a refund altered its original receivable", async () => {
    const f = await fixture();
    const settlement = await settleContact(db, f.user.id, { contactId: f.contact.id, accountId: f.bank.id, currency: "ARS", amount: "19000", direction: "receive", netMutual: true, clientMutationId: randomUUID(), reason: "Receipt" });
    await createPurchaseRefund(db, f.user.id, f.input());
    await expect(reverseContactSettlement(db, f.user.id, { id: settlement.id, clientMutationId: randomUUID(), reason: "Reverse" })).rejects.toThrow("reintegros");
  });
  it("supports successive partial refunds up to exactly the original allocation", async () => {
    const f = await fixture();
    await createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "10000", contactAmount: "10000" });
    await createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "90904", contactAmount: "10000" });
    expect((await accountBalanceFor(db, f.card.id)).toString()).toBe("0");
    expect(await f.api.recovery.list()).toHaveLength(0);
    await expect(createPurchaseRefund(db, f.user.id, { ...f.input(), amount: "0.0001", contactAmount: "0" })).rejects.toThrow("supera la compra");
    expect((await f.api.movement.refunds({ purchaseId: f.purchase.id })).refunds).toHaveLength(2);
  });
  it("refunds personal purchases and rejects invented contact shares or reuse of another operation key", async () => {
    const f = await fixture(); const key = randomUUID();
    const personal = await f.api.movement.create({ type: "expense", accountFromId: f.bank.id, amountFrom: "50", occurredAt: "2026-11-01T12:00:00Z", clientMutationId: key });
    const input = { ...f.input(), purchaseId: personal.id, amount: "50", contactAmount: "0" };
    await expect(createPurchaseRefund(db, f.user.id, { ...input, clientMutationId: key })).rejects.toThrow("clave");
    await expect(createPurchaseRefund(db, f.user.id, { ...input, contactAmount: "1" })).rejects.toThrow("contacto");
    expect(await createPurchaseRefund(db, f.user.id, input)).toMatchObject({ ownAmount: "50", recoveryReduction: "0", contactCredit: "0" });
  });
  it("preserves prior mutual netting and records the refunded excess as contact debt", async () => {
    const f = await fixture();
    await f.api.movement.create({ type: "contact_expense", contactId: f.contact.id, bucketId: f.category.id, amount: "20000", bucketAmount: "20000" });
    await settleContact(db, f.user.id, { contactId: f.contact.id, currency: "ARS", direction: "offset", netMutual: true, clientMutationId: randomUUID(), reason: "Offset" });
    expect(await createPurchaseRefund(db, f.user.id, f.input())).toMatchObject({ recoveryReduction: "0", contactCredit: "2999.5" });
    const balance = (await contactWorkspace(db, f.user.id)).contacts[0].balances[0];
    expect(balance).toMatchObject({ credit: "0", debt: "2999.5", net: "-2999.5" });
    await settleContact(db, f.user.id, { contactId: f.contact.id, accountId: f.bank.id, currency: "ARS", amount: "2999.5", direction: "pay", netMutual: true, clientMutationId: randomUUID(), reason: "Return refund share" });
    expect((await contactWorkspace(db, f.user.id)).contacts[0].balances[0]).toMatchObject({ credit: "0", debt: "0", net: "0" });
  });
  it("requires review after a non-monetary cancellation, without inventing an overpayment", async () => {
    const f = await fixture();
    await cancelRecovery(db, f.user.id, { recoveryId: f.recovery.id, amount: "1000", reason: "Agreed loss", clientMutationId: randomUUID() });
    await expect(createPurchaseRefund(db, f.user.id, f.input())).rejects.toThrow("cancelados sin cobro");
    expect((await listPurchaseRefunds(db, f.user.id, f.purchase.id)).refunds).toHaveLength(0);
  });
  it("blocks payment-method correction even when a refund had no shared portion", async () => {
    const f = await fixture(false);
    await createPurchaseRefund(db, f.user.id, { ...f.input(), contactAmount: "0" });
    await expect(previewPaymentCorrection(db, f.user.id, { movementId: f.purchase.id, cardId: f.card.id })).rejects.toThrow("tiene reintegros");
  });
  it("requires write scope and exposes read-only lookup", async () => {
    const f = await fixture();
    expect(toolDefinitions.map((t) => t.name)).toContain("refund_purchase");
    await expect(handleToolCall(db, f.user.id, "refund_purchase", f.input(), ["buckets:read"])).rejects.toThrow("buckets:write");
    expect(await handleToolCall(db, f.user.id, "list_purchase_refunds", { purchaseId: f.purchase.id }, ["buckets:read"])).toMatchObject({ refunds: [] });
  });
});
