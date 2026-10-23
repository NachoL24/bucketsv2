import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "./movements";
import { createCreditCard } from "./credit-cards";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { getOverview } from "./overview";
import { contactWorkspace, settleContact, reverseContactSettlement } from "@/server/features/contact-settlements";
import { correctPaymentMethod, previewPaymentCorrection, PAYMENT_CORRECTION, PAYMENT_RECOVERY_FUNDING } from "./payment-method-correction";
import { deleteMovement } from "./movement-delete";

beforeEach(resetDb);
async function fixture(allocated = "17750", paid = "7250", sourceCurrency: "ARS" | "USD" = "ARS", bucketCurrency: "ARS" | "USD" = "ARS") {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "test", fxRateUsdArs: "1610" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Synthetic Galicia", type: "bank", currency: "ARS" } });
  const card = await createCreditCard(db, user.id, { name: "Synthetic Visa", currency: "ARS" });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Supermercado", currency: bucketCurrency } });
  await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: "1106766.25" });
  await db.bucketPeriod.create({ data: { bucketId: bucket.id, sourceCurrency, allocated, periodStart: new Date("2026-10-01") } });
  const movement = await createMovement(db, user.id, { type: "expense", accountFromId: bank.id, amountFrom: "25000", bucketId: bucket.id,
    bucketAmount: "17750", sharedWith: "Synthetic Cami", description: "Synthetic Barista" });
  const contact = await db.contact.findFirstOrThrow({ where: { userId: user.id } });
  const receipt = paid === "0" ? null : await settleContact(db, user.id, { contactId: contact.id, accountId: bank.id,
    currency: "ARS", direction: "receive", amount: paid, reason: "Synthetic receipt", netMutual: true, clientMutationId: randomUUID() });
  const target = { movementId: movement.id, cardId: card.account.id };
  const input = { ...target, snapshot: (await previewPaymentCorrection(db, user.id, target)).snapshot, reason: "Actually paid with Visa", clientMutationId: randomUUID() };
  return { user, bank, card, bucket, movement, contact, receipt, target, input };
}

describe("audited cash-expense to credit-card correction", () => {
  it("matches Barista balances with existing card debt and fully funded previous purchases", async () => {
    const f = await fixture();
    const prior = await db.bucket.create({ data: { userId: f.user.id, name: "Prior purchases", currency: "ARS" } });
    await db.bucketPeriod.create({ data: { bucketId: prior.id, sourceCurrency: "ARS", allocated: "1009691.49", periodStart: new Date("2026-10-01") } });
    await createMovement(db, f.user.id, { type: "credit_expense", accountToId: f.card.account.id, amountTo: "1009691.49", bucketId: prior.id });
    const before = await getOverview(db, f.user.id);
    const preview = await previewPaymentCorrection(db, f.user.id, f.target);
    expect(preview.bank).toMatchObject({ before: "1089016.25", after: "1114016.25" });
    expect(preview.card).toMatchObject({ before: "1009691.49", after: "1034691.49" });
    expect(preview).toMatchObject({ ownCoverage: "17750", receiptCoverage: "7250", remainingGap: "0" });
    await correctPaymentMethod(db, f.user.id, { ...f.input, snapshot: preview.snapshot });
    const after = await getOverview(db, f.user.id);
    expect(after.toAssign).toEqual(before.toAssign);
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("1034691.49");
    expect((await contactWorkspace(db, f.user.id, f.contact.id)).contacts[0].balances[0].net).toBe("0");
  });
  it("preserves foreign reserve provenance without consuming the category twice", async () => {
    const f = await fixture("20", "7250", "USD", "USD");
    const category = await bucketSlicesFor(db, f.bucket.id);
    const original = await db.movement.findUniqueOrThrow({ where: { id: f.movement.id } });
    expect(original.bucketCoveredDelta!.lt(0)).toBe(true);
    const preview = await previewPaymentCorrection(db, f.user.id, f.target);
    await correctPaymentMethod(db, f.user.id, { ...f.input, snapshot: preview.snapshot });
    const payment = await bucketSlicesFor(db, f.card.paymentBucket.id);
    expect(payment.reserves.USD.toString()).toBe(original.bucketCoveredDelta!.abs().toString());
    expect(payment.firm.toString()).toBe(preview.receiptCoverage);
    expect(await bucketSlicesFor(db, f.bucket.id)).toEqual(category);
    await reverseContactSettlement(db, f.user.id, { id: f.receipt!.id, reason: "Refund", clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).reserves).toEqual(payment.reserves);
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("0");
  });
  it("does not invent coverage from foreign reserves untouched by the original same-currency debit", async () => {
    const f = await fixture("20", "7250", "USD");
    const category = await bucketSlicesFor(db, f.bucket.id);
    expect(category.reserves.USD.toString()).toBe("20");
    const preview = await previewPaymentCorrection(db, f.user.id, f.target);
    expect(preview.ownCoverage).toBe("0");
    await correctPaymentMethod(db, f.user.id, f.input);
    expect(await bucketSlicesFor(db, f.bucket.id)).toEqual(category);
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("7250");
  });
  it("caps receipt funding when the destination already has excess coverage", async () => {
    const f = await fixture();
    await db.bucketPeriod.create({ data: { bucketId: f.card.paymentBucket.id, sourceCurrency: "ARS", allocated: "20000", periodStart: new Date("2026-10-01") } });
    const preview = await previewPaymentCorrection(db, f.user.id, f.target);
    expect(preview.receiptCoverage).toBe("0");
    await correctPaymentMethod(db, f.user.id, { ...f.input, snapshot: preview.snapshot });
    expect(await db.movement.count({ where: { source: PAYMENT_RECOVERY_FUNDING } })).toBe(0);
    await reverseContactSettlement(db, f.user.id, { id: f.receipt!.id, reason: "Refund", clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("37750");
  });
  it("preserves the exact paid principal, immutable ledger and receipt; adjusts cash/debt/coverage only once", async () => {
    const f = await fixture();
    const entries = await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } });
    const recoveries = await db.recovery.findMany();
    const receipt = await db.contactSettlement.findUniqueOrThrow({ where: { id: f.receipt!.id } });
    const before = await getOverview(db, f.user.id);
    const [a,b] = await Promise.all([correctPaymentMethod(db, f.user.id, f.input), correctPaymentMethod(db, f.user.id, f.input)]);
    expect(a).toEqual(b);
    expect(await db.movement.count({ where: { source: PAYMENT_CORRECTION } })).toBe(1);
    const after = await getOverview(db, f.user.id);
    expect(Number(after.accounts.find(a => a.id === f.bank.id)!.balance)-Number(before.accounts.find(a => a.id === f.bank.id)!.balance)).toBe(25000);
    expect((await accountBalanceFor(db, f.card.account.id)).toString()).toBe("25000");
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("25000");
    expect(after.buckets.find(b => b.id === f.bucket.id)).toEqual(before.buckets.find(b => b.id === f.bucket.id));
    expect(after.toAssign).toEqual(before.toAssign);
    expect(after.reconciliation.every(r => r.isReconciled)).toBe(true);
    expect(await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } })).toEqual(entries);
    expect(await db.recovery.findMany()).toEqual(recoveries);
    expect(await db.contactSettlement.findUnique({ where: { id: receipt.id } })).toEqual(receipt);
    const changed = await db.movement.findUniqueOrThrow({ where: { id: f.movement.id } });
    expect(changed).toMatchObject({ type: "credit_expense", accountFromId: null, accountToId: f.card.account.id, description: f.movement.description, occurredAt: f.movement.occurredAt });
    expect(await db.movement.count({ where: { type: "income" } })).toBe(2);
    await expect(correctPaymentMethod(db, f.user.id, { ...f.input, clientMutationId: randomUUID() })).rejects.toThrow();
    await expect(correctPaymentMethod(db, f.user.id, { ...f.input, reason: "Different" })).rejects.toThrow("clave");
    await expect(deleteMovement(db, f.user.id, a.id)).rejects.toThrow("auditoría");
    await expect(deleteMovement(db, f.user.id, f.movement.id)).rejects.toThrow("auditoría");
    const funding = await db.movement.findFirstOrThrow({ where: { source: PAYMENT_RECOVERY_FUNDING } });
    await expect(deleteMovement(db, f.user.id, funding.id)).rejects.toThrow("auditoría");
    await reverseContactSettlement(db, f.user.id, { id: receipt.id, reason: "Synthetic refund", clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("17750");
    expect((await contactWorkspace(db, f.user.id, f.contact.id)).contacts[0].balances[0].net).toBe("7250");
    expect((await db.recovery.findMany({ where: { status: "open" } }))[0].movementId).toBe(f.movement.id);
  });
  it.each([["0","0","0"],["1000","3000","4000"],["17750","0","17750"],["17750","3000","20750"]])("keeps original coverage %s and cash receipts %s", async (allocated,paid,coverage) => {
    const f = await fixture(allocated,paid);
    const category = await bucketSlicesFor(db,f.bucket.id);
    await correctPaymentMethod(db,f.user.id,f.input);
    expect((await bucketSlicesFor(db,f.card.paymentBucket.id)).firm.toString()).toBe(coverage);
    expect(await bucketSlicesFor(db,f.bucket.id)).toEqual(category);
    expect((await contactWorkspace(db,f.user.id,f.contact.id)).contacts[0].balances[0].net).toBe(String(7250-Number(paid)));
  });
  it("rejects stale previews, foreign ownership, foreign cards and legacy missing provenance atomically", async () => {
    const f = await fixture(); const foreign = await fixture();
    await expect(correctPaymentMethod(db,foreign.user.id,f.input)).rejects.toThrow("Gasto no encontrado");
    await expect(previewPaymentCorrection(db,f.user.id,{...f.target,cardId:foreign.card.account.id})).rejects.toThrow("tarjeta propia");
    await createMovement(db,f.user.id,{type:"income",accountToId:f.bank.id,amountTo:"10"});
    await expect(correctPaymentMethod(db,f.user.id,f.input)).rejects.toThrow("cambiaron");
    await db.movement.update({where:{id:f.movement.id},data:{bucketCoveredDelta:null}});
    await expect(previewPaymentCorrection(db,f.user.id,f.target)).rejects.toThrow("financiación original");
    expect(await db.movement.count({where:{source:PAYMENT_CORRECTION}})).toBe(0);
  });
  it("refuses refund when the newly reserved cash was consumed", async () => {
    const f=await fixture(); await correctPaymentMethod(db,f.user.id,f.input);
    await createMovement(db,f.user.id,{type:"credit_payment",accountFromId:f.bank.id,accountToId:f.card.account.id,amount:"25000"});
    const before=await getOverview(db,f.user.id);
    await expect(reverseContactSettlement(db,f.user.id,{id:f.receipt!.id,reason:"Refund",clientMutationId:randomUUID()})).rejects.toThrow("reserva");
    expect(await getOverview(db,f.user.id)).toEqual(before);
  });
  it("supports collecting the open remainder and independently reversing both receipts", async () => {
    const f = await fixture("17750", "3000");
    await correctPaymentMethod(db, f.user.id, f.input);
    const remaining = await settleContact(db, f.user.id, { contactId: f.contact.id, accountId: f.bank.id, currency: "ARS",
      direction: "receive", amount: "4250", reason: "Remaining cash", netMutual: true, clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("25000");
    await reverseContactSettlement(db, f.user.id, { id: f.receipt!.id, reason: "Refund first", clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("22000");
    await reverseContactSettlement(db, f.user.id, { id: remaining.id, reason: "Refund second", clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("17750");
    expect((await contactWorkspace(db, f.user.id, f.contact.id)).contacts[0].balances[0].net).toBe("7250");
  });
  it("serializes competing correction keys so only one can alter the original expense", async () => {
    const f = await fixture();
    const result = await Promise.allSettled([correctPaymentMethod(db, f.user.id, f.input), correctPaymentMethod(db, f.user.id, { ...f.input, clientMutationId: randomUUID() })]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.movement.count({ where: { source: PAYMENT_CORRECTION } })).toBe(1);
    expect((await accountBalanceFor(db, f.card.account.id)).toString()).toBe("25000");
  });
});
