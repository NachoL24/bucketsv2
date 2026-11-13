import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createCreditCard } from "./credit-cards";
import { createMovement } from "./movements";
import { getOverview } from "./overview";
import { bucketSlicesFor } from "./bucket-queries";
import { applyCardPayment, previewCardPayment, reverseCardPayment, cardPaymentExchanges } from "./card-payment";
import { paymentReleaseForeignSlice } from "./payment-bucket";
import { allocateExchange, reverseExchangeAllocation } from "./fx-allocation";
import { deleteMovement } from "./movement-delete";
import { money } from "@/lib/money";
import { handleToolCall } from "@/server/mcp/tools";
import { requiredToolScope } from "@/server/mcp/scopes";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { featureHandlers } from "@/server/features/registry";

beforeEach(resetDb);
async function fixture({ currency = "ARS", cash = "1000", firm = "200", foreign = "1", debt = "700", rate = "1000" }: { currency?: "ARS" | "USD"; cash?: string; firm?: string; foreign?: string; debt?: string; rate?: string | null } = {}) {
  const user = await db.user.create({ data: { email: `${randomUUID()}@payment.test.invalid`, passwordHash: "synthetic", fxRateUsdArs: rate } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Banco sintético", type: "bank", currency } });
  const foreignCurrency = currency === "ARS" ? "USD" : "ARS";
  const otherBank = await db.account.create({ data: { userId: user.id, name: "Otra moneda", type: "bank", currency: foreignCurrency } });
  const { account: card, paymentBucket: bucket } = await createCreditCard(db, user.id, { name: "Tarjeta sintética", currency });
  if (money(cash).gt(0)) await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: cash });
  await createMovement(db, user.id, { type: "income", accountToId: otherBank.id, amountTo: "10000" });
  // Explicit synthetic starting slices, no household data.
  await db.bucketPeriod.createMany({ data: [
    { bucketId: bucket.id, periodStart: new Date("2026-01-01"), sourceCurrency: currency, allocated: firm },
    { bucketId: bucket.id, periodStart: new Date("2026-01-01"), sourceCurrency: foreignCurrency, allocated: foreign },
  ] });
  await db.movement.create({ data: { userId: user.id, type: "credit_expense", occurredAt: new Date(), accountToId: card.id, amountTo: debt, currencyTo: currency, bucketDelta: "0" } });
  const input = { accountFromId: bank.id, accountToId: card.id, amount: "700", occurredAt: "2026-11-13T12:00:00.000Z", useFreeFunds: true, releaseExcess: true, keepForeign: "0" };
  const apply = async (overrides = {}) => { const request = { ...input, ...overrides }; const preview = await previewCardPayment(db, user.id, request); return applyCardPayment(db, user.id, { ...request, previewToken: preview.previewToken, clientMutationId: randomUUID() }); };
  return { user, bank, otherBank, card, bucket, input, apply };
}

describe("unified card payment", () => {
  it.each(["tRPC", "MCP", "features"])("%s uses the same atomic reviewed service", async via => {
    const f = await fixture();
    const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: f.user.id }, expires: "2099-01-01" } }));
    const handlers = featureHandlers(db, f.user.id);
    const p = await previewCardPayment(db, f.user.id, f.input);
    const input = { ...f.input, previewToken: p.previewToken, clientMutationId: randomUUID() };
    const result = via === "tRPC" ? await api.movement.cardPaymentApply(input) : via === "MCP" ? await handleToolCall(db, f.user.id, "register_card_payment", input, ["buckets:write"]) : await handlers.cardPaymentApply(input);
    expect(result).toMatchObject({ preview: p, reversed: false });
    expect(await db.movement.count({ where: { type: "credit_payment" } })).toBe(1);
  });
  it("requires write scopes for registration and reversal, and read scope for previews", async () => {
    const f = await fixture();
    expect(requiredToolScope("preview_card_payment")).toBe("buckets:read");
    expect(requiredToolScope("list_card_payment_exchanges")).toBe("buckets:read");
    expect(requiredToolScope("register_card_payment")).toBe("buckets:write");
    expect(requiredToolScope("reverse_card_payment")).toBe("buckets:write");
    await expect(handleToolCall(db, f.user.id, "register_card_payment", {}, ["buckets:read"])).rejects.toMatchObject({ scope: "buckets:write" });
    expect(await handleToolCall(db, f.user.id, "preview_card_payment", f.input, ["buckets:read"])).toMatchObject({ cover: "500" });
  });
  it("covers only the payment gap, releases excess, preserves cash/debt invariants and exactly reverses", async () => {
    const f = await fixture(); const before = await getOverview(db, f.user.id);
    const p = await featureHandlers(db, f.user.id).cardPaymentPreview(f.input);
    expect(p).toMatchObject({ cover: "500", release: "1", after: { account: "300", debt: "0", firm: "0", foreign: "0", free: "300" } });
    expect(await db.movement.count({ where: { source: "card_payment" } })).toBe(0);
    const r = await f.apply(); const after = await getOverview(db, f.user.id);
    expect(after.buckets.find(b => b.id === f.bucket.id)).toMatchObject({ firm: "0", reserves: { USD: "0" } });
    expect(after.toAssign).toEqual(expect.arrayContaining([{ currency: "ARS", amount: "300" }, { currency: "USD", amount: "10000" }]));
    expect(after.reconciliation.every(r => r.isReconciled)).toBe(true);
    expect(after.netWorth.netWorthByCurrency).toEqual(before.netWorth.netWorthByCurrency);
    const undo = await reverseCardPayment(db, f.user.id, { movementId: r.movementId });
    expect(undo.reversed).toBe(true);
    expect(await reverseCardPayment(db, f.user.id, { movementId: r.movementId })).toEqual(undo);
    const restored = await getOverview(db, f.user.id);
    expect(restored.accounts).toEqual(before.accounts); expect(restored.buckets).toEqual(before.buckets); expect(restored.toAssign).toEqual(before.toAssign);
  });
  it("partial payment retains foreign coverage for remaining debt plus negative firm", async () => {
    const f = await fixture({ cash: "100", firm: "0", debt: "700", foreign: "1" });
    const r = await f.apply({ amount: "300" });
    expect(r.preview).toMatchObject({ cover: "100", release: "0.4", budgetShortfall: "200", insufficientAccount: true, after: { firm: "-200", debt: "400", foreign: "0.6", free: "0", coverage: "400" } });
    expect((await bucketSlicesFor(db, f.bucket.id, f.user.id)).firm.toString()).toBe("-200");
  });
  it("zero remaining debt never releases the foreign coverage of a firm deficit", async () => {
    const f = await fixture({ cash: "0", firm: "0" }); const r = await f.apply();
    expect(r.preview).toMatchObject({ cover: "0", release: "0.3", budgetShortfall: "700", after: { debt: "0", firm: "-700", foreign: "0.7", coverage: "0" } });
  });
  it("negative free money cannot fund the payment or steal another category", async () => {
    const f = await fixture({ cash: "100", firm: "200" });
    const p = await previewCardPayment(db, f.user.id, f.input);
    expect(p.before.free).toBe("-100"); expect(p.cover).toBe("0"); expect(p.after.free).toBe("-100"); expect(p.after.firm).toBe("-500");
  });
  it.each([null, "1000"])("supports reference rate %s without inventing an exchange", async rate => {
    const f = await fixture({ rate, cash: "100", firm: "0" }); const r = await f.apply();
    expect(r.preview.release).toBe(rate === null ? "0" : "0.4");
    expect(r.preview.after.coverage).toBe(rate === null ? null : "0");
    expect(await db.movement.count({ where: { type: "exchange" } })).toBe(0);
    expect(await db.movement.count({ where: { type: "income" } })).toBe(2);
  });
  it("supports USD payments, explicit margin, no free funding and preserving all reserves", async () => {
    const f = await fixture({ currency: "USD", cash: "500", firm: "100", foreign: "100000", debt: "150" });
    const r = await f.apply({ amount: "150", keepForeign: "25000" });
    expect(r.preview).toMatchObject({ currency: "USD", sourceCurrency: "ARS", cover: "50", release: "75000", after: { foreign: "25000" } });
    await reverseCardPayment(db, f.user.id, { movementId: r.movementId });
    const p = await previewCardPayment(db, f.user.id, { ...f.input, amount: "150", useFreeFunds: false, releaseExcess: false });
    expect(p).toMatchObject({ cover: "0", release: "0", after: { firm: "-50", foreign: "100000" } });
  });
  it("card credit after a refund/overpayment never creates bank cash or over-releases", async () => {
    const f = await fixture({ debt: "-100", firm: "0", cash: "0" }); const r = await f.apply({ amount: "50" });
    expect(r.preview).toMatchObject({ after: { account: "-50", debt: "-150", firm: "-50", foreign: "0.05" }, release: "0.95" });
  });
  it("replays one compound receipt concurrently and rejects changed payloads and stale previews", async () => {
    const f = await fixture(); const p = await previewCardPayment(db, f.user.id, f.input);
    const request = { ...f.input, previewToken: p.previewToken, clientMutationId: randomUUID() };
    const [a, b] = await Promise.all([applyCardPayment(db, f.user.id, request), applyCardPayment(db, f.user.id, request)]);
    expect(a).toEqual(b); expect(await db.movement.count({ where: { type: "credit_payment" } })).toBe(1);
    await expect(applyCardPayment(db, f.user.id, { ...request, amount: "1" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(applyCardPayment(db, f.user.id, { ...request, clientMutationId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    await db.account.update({ where: { id: f.bank.id }, data: { archivedAt: new Date() } });
    expect(await applyCardPayment(db, f.user.id, request)).toEqual(a);
    const stranger = await db.user.create({ data: { email: "stranger@test.invalid", passwordHash: "synthetic" } });
    await expect(applyCardPayment(db, stranger.id, request)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("revalidates account, debt, free money, FX quote, and archive before commit", async () => {
    const f = await fixture(); const p = await previewCardPayment(db, f.user.id, f.input);
    await createMovement(db, f.user.id, { type: "income", accountToId: f.bank.id, amountTo: "1" });
    await expect(applyCardPayment(db, f.user.id, { ...f.input, previewToken: p.previewToken, clientMutationId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.movement.count({ where: { source: "card_payment" } })).toBe(0);
  });
  it("links only an explicitly selected prior exchange, uses its net rate/cap, and reverses together", async () => {
    const f = await fixture({ cash: "0", firm: "0", foreign: "1", debt: "700" });
    const exchange = await createMovement(db, f.user.id, { type: "exchange", accountFromId: f.otherBank.id, accountToId: f.bank.id, amountFrom: "0.5", amountTo: "800" });
    const options = await cardPaymentExchanges(db, f.user.id, { cardId: f.card.id });
    expect(options).toHaveLength(1); expect(options[0].remainingFrom).toBe("0.5");
    const r = await f.apply({ exchange: { id: exchange.id, amountFrom: "0.4" } });
    expect(r.preview).toMatchObject({ exchange: { convertedTo: "640", netRate: "1600" }, cover: "60", after: { firm: "0", debt: "0", foreign: "0", free: "100" } });
    expect(await db.movement.count({ where: { type: "exchange" } })).toBe(1);
    expect(await db.fxAllocation.count()).toBe(1);
    const allocation = await db.fxAllocation.findFirstOrThrow();
    await expect(reverseExchangeAllocation(db, f.user.id, allocation.id)).rejects.toThrow("pago completo");
    await expect(deleteMovement(db, f.user.id, r.movementId)).rejects.toThrow("Revertir pago");
    await reverseCardPayment(db, f.user.id, { movementId: r.movementId });
    expect((await bucketSlicesFor(db, f.bucket.id, f.user.id)).reserves.USD.toString()).toBe("1");
    expect((await cardPaymentExchanges(db, f.user.id, { cardId: f.card.id }))[0].remainingFrom).toBe("0.5");
  });
  it("excludes fully assigned conversions and rejects over-cap selection without any write", async () => {
    const f = await fixture();
    const exchange = await createMovement(db, f.user.id, { type: "exchange", accountFromId: f.otherBank.id, accountToId: f.bank.id, amountFrom: "0.5", amountTo: "800" });
    await allocateExchange(db, f.user.id, { exchangeId: exchange.id, requestId: randomUUID(), selections: [{ bucketFromId: f.bucket.id, bucketToId: f.bucket.id, amountFrom: "0.5" }] });
    expect(await cardPaymentExchanges(db, f.user.id, { cardId: f.card.id })).toHaveLength(0);
    await expect(f.apply({ exchange: { id: exchange.id, amountFrom: "0.1" } })).rejects.toThrow("cupo");
    expect(await db.movement.count({ where: { source: "card_payment" } })).toBe(0);
  });
  it("retains the ceiling at four decimals and never releases a rounding deficit", async () => {
    const f = await fixture({ cash: "2", firm: "0", debt: "3", foreign: "1", rate: "3" });
    const r = await f.apply({ amount: "2" });
    expect(r.preview).toMatchObject({ release: "0.6666", after: { debt: "1", foreign: "0.3334", coverage: "1.0002" } });
    await expect(f.apply({ amount: "0.00001" })).rejects.toThrow();
  });
  it("serializes separate confirmations of one snapshot", async () => {
    const f = await fixture(); const p = await previewCardPayment(db, f.user.id, f.input);
    const results = await Promise.allSettled([1, 2].map(() => applyCardPayment(db, f.user.id, { ...f.input, previewToken: p.previewToken, clientMutationId: randomUUID() })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.movement.count({ where: { userId: f.user.id, type: "credit_payment" } })).toBe(1);
  });
  it.each(["tRPC", "MCP", "features"])("%s cannot archive a paid card and hide its reserve deficit", async via => {
    const f = await fixture({ cash: "0", firm: "0" }); await f.apply();
    const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: f.user.id }, expires: "2099-01-01" } }));
    const action = via === "tRPC" ? api.account.archive({ id: f.card.id }) : via === "MCP" ? handleToolCall(db, f.user.id, "archive_account", { id: f.card.id }, ["buckets:write"]) : featureHandlers(db, f.user.id).accountArchive({ id: f.card.id });
    await expect(action).rejects.toThrow("reserva de pago");
    expect((await db.account.findUniqueOrThrow({ where: { id: f.card.id } })).archivedAt).toBeNull();
    expect((await db.bucket.findUniqueOrThrow({ where: { id: f.bucket.id } })).archivedAt).toBeNull();
  });
  it("legacy release cannot discard the backing of a deficit even with card credit", async () => {
    const f = await fixture({ cash: "0", firm: "0", debt: "0" });
    await f.apply({ amount: "100", releaseExcess: false });
    await expect(paymentReleaseForeignSlice(db, f.user.id, { bucketId: f.bucket.id, sourceCurrency: "USD", amount: "1" })).rejects.toThrow("faltante");
  });
  it("rejects changed exchange capacity after preview and rolls back all payment legs", async () => {
    const f = await fixture();
    const exchange = await createMovement(db, f.user.id, { type: "exchange", accountFromId: f.otherBank.id, accountToId: f.bank.id, amountFrom: "0.5", amountTo: "800" });
    const request = { ...f.input, exchange: { id: exchange.id, amountFrom: "0.5" } };
    const p = await previewCardPayment(db, f.user.id, request);
    await allocateExchange(db, f.user.id, { exchangeId: exchange.id, requestId: randomUUID(), selections: [{ bucketFromId: f.bucket.id, bucketToId: f.bucket.id, amountFrom: "0.1" }] });
    await expect(applyCardPayment(db, f.user.id, { ...request, previewToken: p.previewToken, clientMutationId: randomUUID() })).rejects.toThrow("cupo");
    expect(await db.movement.count({ where: { userId: f.user.id, source: "card_payment" } })).toBe(0);
  });
  it("rolls back payment and children on a later write failure", async () => {
    const f = await fixture(); const before = await getOverview(db, f.user.id);
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION fail_card_payment_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.source = 'card_payment' AND NEW.reserve_delta IS NOT NULL THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END; $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER fail_card_payment_test BEFORE INSERT ON movements FOR EACH ROW EXECUTE FUNCTION fail_card_payment_test()`);
    try { await expect(f.apply()).rejects.toThrow(); }
    finally { await db.$executeRawUnsafe(`DROP TRIGGER fail_card_payment_test ON movements`); await db.$executeRawUnsafe(`DROP FUNCTION fail_card_payment_test()`); }
    expect(await db.movement.count({ where: { source: "card_payment" } })).toBe(0);
    expect((await getOverview(db, f.user.id)).accounts).toEqual(before.accounts);
  });
  it("refuses reversal if released foreign funds have since been assigned", async () => {
    const f = await fixture(); const r = await f.apply();
    await db.bucketPeriod.updateMany({ where: { bucketId: f.bucket.id, sourceCurrency: "USD" }, data: { allocated: "10001" } });
    await expect(reverseCardPayment(db, f.user.id, { movementId: r.movementId })).rejects.toThrow("ya fue asignado");
    expect(await db.movement.count({ where: { source: "card_payment_reversal" } })).toBe(0);
  });
});
