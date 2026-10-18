import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/router";
import { handleToolCall } from "@/server/mcp/tools";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { money } from "@/lib/money";

beforeEach(resetDb);

async function fixture(currency: "ARS" | "USD" = "ARS") {
  const user = await db.user.create({ data: { email: "receipt@example.com", passwordHash: "x", fxRateUsdArs: "1000" } });
  const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } }));
  const bank = await api.account.create({ name: "Test bank", type: "bank", currency });
  const { account: card, paymentBucket } = await api.account.createCreditCard({ name: "Test card", currency });
  const category = await api.bucket.create({ name: "Test category", currency });
  await api.bucket.fund(currency === "ARS"
    ? { bucketId: category.id, amount: "0.06", sourceCurrency: "USD", indicativeRate: "1000" }
    : { bucketId: category.id, amount: "60" });
  const expense = await api.movement.create({ type: "credit_expense", accountToId: card.id, bucketId: category.id, amountTo: "100", bucketAmount: "60", sharedWith: "Test contact" });
  const recovery = (await api.recovery.list())[0];
  const input = (amount = "40") => ({ recoveryId: recovery.id, amount, accountToId: bank.id, clientMutationId: randomUUID() });
  return { user, api, bank, card, paymentBucket, expense, recovery, input };
}

describe("credit recovery reservation", () => {
  it.each(["app", "MCP"])("caps %s collection by total ARS/USD coverage and leaves excess unallocated", async (channel) => {
    const f = await fixture();
    await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "20" });
    const before = await f.api.overview.get();
    const input = f.input();
    const result = channel === "app" ? await f.api.recovery.settle(input)
      : await handleToolCall(db, f.user.id, "settle_recovery", input);
    expect(result).toMatchObject({ reservedAmount: "20", unallocatedAmount: "20", remaining: "0", allocationReason: "reserved" });
    const after = await f.api.overview.get();
    expect(after.buckets.find((b) => b.id === f.paymentBucket.id)).toMatchObject({ available: "100", firm: "40" });
    expect(money(after.toAssign.find((p) => p.currency === "ARS")!.amount).minus(before.toAssign.find((p) => p.currency === "ARS")!.amount).toString()).toBe("20");
    const slices = await bucketSlicesFor(db, f.paymentBucket.id);
    expect(slices.reserves.USD.toString()).toBe("0.06");
    expect((await accountBalanceFor(db, f.card.id)).toString()).toBe("100");
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("40");
    expect(await db.movement.findUnique({ where: { id: result.fundingMovementId } })).toMatchObject({ parentMovementId: result.settlementMovementId, bucketToId: f.paymentBucket.id, source: "recovery" });
  });

  it("allocates each partial receipt without converting foreign slices", async () => {
    const f = await fixture();
    expect(await f.api.recovery.settle(f.input("15"))).toMatchObject({ reservedAmount: "15", remaining: "25" });
    expect(await f.api.recovery.settle(f.input("25"))).toMatchObject({ reservedAmount: "25", remaining: "0" });
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("40");
    expect(await f.api.recovery.list()).toEqual([]);
  });

  it("uses the current reference rate rather than the expense rate", async () => {
    const f = await fixture();
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: "1500" } });
    expect(await f.api.recovery.settle(f.input())).toMatchObject({ reservedAmount: "10", unallocatedAmount: "30" });
  });

  it("records missing-FX receipts without allocating them, including on retry after FX is set", async () => {
    const f = await fixture();
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: null } });
    const input = f.input();
    const result = await f.api.recovery.settle(input);
    expect(result).toMatchObject({ reservedAmount: "0", unallocatedAmount: "40", allocationReason: "missing_fx" });
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: "1000" } });
    expect(await f.api.recovery.settle(input)).toEqual(result);
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("0");
  });

  it.each(["paid", "covered", "archived"])("leaves receipts unallocated when the card is %s", async (state) => {
    const f = await fixture();
    if (state === "covered") await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "40" });
    if (state === "paid") {
      await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "100" });
      await f.api.movement.create({ type: "credit_payment", accountFromId: f.bank.id, accountToId: f.card.id, amount: "100" });
    }
    if (state === "archived") await db.account.update({ where: { id: f.card.id }, data: { archivedAt: new Date() } });
    expect(await f.api.recovery.settle(f.input())).toMatchObject({ reservedAmount: "0", unallocatedAmount: "40", fundingMovementId: null });
  });

  it("reserves firm USD for a USD card and preserves currency validation", async () => {
    const f = await fixture("USD");
    const ars = await f.api.account.create({ name: "Other currency", type: "bank", currency: "ARS" });
    await expect(f.api.recovery.settle({ ...f.input(), accountToId: ars.id })).rejects.toThrow("misma moneda");
    expect(await f.api.recovery.settle(f.input())).toMatchObject({ reservedAmount: "40", unallocatedAmount: "0", currency: "USD" });
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("100");
  });

  it("rounds allocation down so fractional FX valuation cannot over-reserve", async () => {
    const f = await fixture();
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: "1000.0001" } });
    expect(await f.api.recovery.settle(f.input())).toMatchObject({ reservedAmount: "39.9999", unallocatedAmount: "0.0001" });
  });

  it("collects and funds exactly once for concurrent identical retries", async () => {
    const f = await fixture();
    const input = f.input("20");
    const [a, b] = await Promise.all([f.api.recovery.settle(input), f.api.recovery.settle(input)]);
    expect(a).toEqual(b);
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("20");
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("20");
    expect(await db.contactLedgerEntry.count({ where: { sourceMovementId: a.settlementMovementId } })).toBe(1);
    await expect(f.api.recovery.settle({ ...input, amount: "10" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.api.recovery.settle({ ...input, recoveryId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not over-collect concurrent distinct partial receipts", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([f.api.recovery.settle(f.input("25")), f.api.recovery.settle(f.input("25"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("25");
    expect((await f.api.recovery.list())[0].amount.toString()).toBe("15");
  });

  it("caps simultaneous recoveries sharing the same card collectively", async () => {
    const f = await fixture();
    await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "30" });
    const category = await f.api.bucket.create({ name: "Another category", currency: "ARS" });
    await f.api.bucket.fund({ bucketId: category.id, amount: "60" });
    await f.api.movement.create({ type: "credit_expense", accountToId: f.card.id, bucketId: category.id, amountTo: "100", bucketAmount: "60", sharedWith: "Other test contact" });
    const other = (await f.api.recovery.list()).find((r) => r.id !== f.recovery.id)!;
    const [a, b] = await Promise.all([f.api.recovery.settle(f.input()), f.api.recovery.settle({ ...f.input(), recoveryId: other.id })]);
    expect(money(a.reservedAmount).plus(b.reservedAmount).toString()).toBe("50");
    expect((await f.api.overview.get()).buckets.find((x) => x.id === f.paymentBucket.id)?.available).toBe("200");
  });

  it("rolls back the income, funding and contact entry if the pending update fails", async () => {
    const f = await fixture();
    await db.$executeRawUnsafe("CREATE FUNCTION reject_test_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic rollback'; END; $$");
    await db.$executeRawUnsafe("CREATE TRIGGER reject_test_receipt BEFORE UPDATE ON recoveries FOR EACH ROW EXECUTE FUNCTION reject_test_receipt()");
    try {
      await expect(f.api.recovery.settle(f.input())).rejects.toThrow();
      expect(await db.movement.count({ where: { source: "recovery" } })).toBe(0);
      expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("0");
      expect(await db.contactLedgerEntry.count()).toBe(1);
      expect((await f.api.recovery.list())[0].amount.toString()).toBe("40");
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER reject_test_receipt ON recoveries");
      await db.$executeRawUnsafe("DROP FUNCTION reject_test_receipt()");
    }
  });

  it("blocks receipt, linked funding and collected expense deletion through both channels", async () => {
    const f = await fixture();
    const result = await f.api.recovery.settle(f.input());
    for (const id of [result.settlementMovementId, result.fundingMovementId!, f.expense.id]) {
      await expect(f.api.movement.delete({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(handleToolCall(db, f.user.id, "delete_movement", { movementId: id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("40");
    expect((await bucketSlicesFor(db, f.paymentBucket.id)).firm.toString()).toBe("40");
  });

  it("also protects historical receipts without a contact entry or recovery source marker", async () => {
    const f = await fixture();
    const income = await f.api.movement.create({ type: "income", accountToId: f.bank.id, amountTo: "40" });
    await db.recovery.update({ where: { id: f.recovery.id }, data: { status: "settled", settlementMovementId: income.id } });
    await expect(f.api.movement.delete({ id: income.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(handleToolCall(db, f.user.id, "delete_movement", { movementId: income.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("40");
  });
});
