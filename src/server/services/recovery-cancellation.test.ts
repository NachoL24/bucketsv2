import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/router";
import { featureHandlers } from "@/server/features/registry";
import { financialReports } from "@/server/features/reports";
import { searchMovements } from "@/server/features/history";
import { cancelRecovery } from "./recovery-cancellation";
import { migrateContactRecovery } from "@/server/features/contact-settlements";
import { money } from "@/lib/money";

beforeEach(resetDb);
async function fixture(type: "expense" | "credit_expense" = "credit_expense", categoryCurrency: "ARS" | "USD" = "ARS", funded = true) {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "x", fxRateUsdArs: "1000" } });
  const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } }));
  const bank = await api.account.create({ name: "Bank", type: "bank", currency: "ARS", initialBalance: funded ? "1000" : "0" });
  const { account: card, paymentBucket } = await api.account.createCreditCard({ name: "Card", currency: "ARS" });
  const category = await api.bucket.create({ name: "Category", currency: categoryCurrency });
  if (funded) await api.bucket.fund({ bucketId: category.id, amount: "200" });
  const expense = await api.movement.create(type === "expense"
    ? { type, accountFromId: bank.id, bucketId: category.id, amountFrom: "100", bucketAmount: "60", sharedWith: "Lucio" }
    : { type, accountToId: card.id, bucketId: category.id, amountTo: "100", bucketAmount: "60", sharedWith: "Lucio" });
  const recovery = (await api.recovery.list())[0];
  const otherExpense = await api.movement.create({ type: "expense", accountFromId: bank.id, bucketId: category.id, amountFrom: "20", bucketAmount: "10", sharedWith: "Cami" });
  const contact = (await api.contact.list()).find((c) => c.name === "Lucio")!;
  const input = (amount = "40") => ({ recoveryId: recovery.id, amount, reason: "Acuerdo no monetario sin cobro", clientMutationId: randomUUID() });
  return { user, api, bank, card, paymentBucket, category, expense, recovery, otherExpense, contact, input };
}

describe("nonmonetary recovery cancellation", () => {
  it.each(["expense", "credit_expense"] as const)("recognizes %s loss, preserves accounts/original and other contacts, and never creates income", async (type) => {
    const f = await fixture(type);
    const before = await f.api.overview.get();
    const original = await db.movement.findUniqueOrThrow({ where: { id: f.expense.id } });
    const cami = (await f.api.contact.list()).find((c) => c.name === "Cami");
    const result = await featureHandlers(db, f.user.id).recoveryCancel(f.input());
    expect(result).toMatchObject({ cancelledAmount: "40", remaining: "0", status: "cancelled" });
    const after = await f.api.overview.get();
    expect(after.accounts).toEqual(before.accounts);
    expect(money(after.buckets.find((b) => b.id === f.paymentBucket.id)!.available).minus(before.buckets.find((b) => b.id === f.paymentBucket.id)!.available).toString()).toBe(type === "expense" ? "0" : "40");
    const category = (v: typeof after) => v.buckets.find((b) => b.id === f.category.id)!;
    expect(money(category(after).available).minus(category(before).available).toString()).toBe("-40");
    expect(money(after.toAssign.find((p) => p.currency === "ARS")!.amount).minus(before.toAssign.find((p) => p.currency === "ARS")!.amount).toString()).toBe(type === "expense" ? "40" : "0");
    expect(after.reconciliation.every((r) => r.isReconciled)).toBe(true);
    expect(await db.movement.findUnique({ where: { id: f.expense.id } })).toEqual(original);
    expect((await f.api.contact.list()).find((c) => c.name === "Cami")).toEqual(cami);
    expect((await f.api.contact.list()).find((c) => c.id === f.contact.id)?.balances).toEqual([]);
    expect((await f.api.recovery.list()).every((r) => r.movementId !== f.expense.id)).toBe(true);
    expect((await f.api.recovery.list({ status: "cancelled" }))[0]).toMatchObject({ settlementKind: "non_monetary", settlementMovementId: result.adjustmentMovementId });
    expect(await db.movement.findUnique({ where: { id: result.adjustmentMovementId } })).toMatchObject({ accountFromId: null, accountToId: null, type: "adjustment", parentMovementId: f.expense.id });
    expect(await db.movement.count({ where: { source: "recovery", userId: f.user.id } })).toBe(0);
    const report = await financialReports(db, f.user.id, { start: "2026-01-01", end: "2026-12-31" });
    expect(report.totals.find((r) => r.currency === "ARS")?.expenses).toBe("110");
    const detail = await f.api.bucket.detail({ id: f.category.id });
    expect(detail.history.reduce((sum, row) => sum + Number(row.spent), 0)).toBe(110);
    const history = await searchMovements(db, f.user.id, { financialFlow: "expense", currency: "ARS" });
    expect(history.rows.some((r) => r.id === result.adjustmentMovementId)).toBe(true);
    for (const id of [f.expense.id, result.adjustmentMovementId]) await expect(f.api.movement.delete({ id })).rejects.toThrow();
  });

  it("serializes identical retries and rejects changed requests and other owners", async () => {
    const f = await fixture(); const input = f.input();
    const [a, b] = await Promise.all([f.api.recovery.cancel(input), f.api.recovery.cancel(input)]);
    expect(a).toEqual(b);
    expect(await f.api.recovery.cancel(input)).toEqual(a);
    expect(await db.movement.count({ where: { source: "recovery_cancellation" } })).toBe(1);
    await expect(f.api.recovery.cancel({ ...input, reason: "Another reason" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.api.recovery.cancel(f.input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    const other = await db.user.create({ data: { email: "other@test.invalid", passwordHash: "x" } });
    await expect(cancelRecovery(db, other.id, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("preserves partial collections and cancellations and closes exactly the remaining amount", async () => {
    const f = await fixture();
    await f.api.recovery.settle({ recoveryId: f.recovery.id, amount: "10", accountToId: f.bank.id, clientMutationId: randomUUID() });
    const partial = f.input("12");
    const result = await f.api.recovery.cancel(partial);
    expect(result.remaining).toBe("18");
    expect(await f.api.recovery.cancel(partial)).toEqual(result);
    await expect(f.api.recovery.cancel(f.input("19"))).rejects.toThrow("saldo pendiente");
    expect((await f.api.recovery.cancel(f.input("18"))).remaining).toBe("0");
    const rows = await db.recovery.findMany({ where: { movementId: f.expense.id } });
    expect(rows.filter((r) => r.status === "cancelled").reduce((s,r) => s + Number(r.amount), 0)).toBe(30);
    expect(rows.filter((r) => r.status === "settled").reduce((s,r) => s + Number(r.amount), 0)).toBe(10);
    expect((await f.api.contact.list()).find((c) => c.id === f.contact.id)?.balances).toEqual([]);
  });

  it("does not over-resolve concurrent receipt and cancellation", async () => {
    const f = await fixture();
    const outcomes = await Promise.allSettled([
      f.api.recovery.cancel(f.input("30")),
      f.api.recovery.settle({ recoveryId: f.recovery.id, amount: "30", accountToId: f.bank.id, clientMutationId: randomUUID() }),
    ]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect((await f.api.recovery.list()).find((r) => r.id === f.recovery.id)?.amount.toString()).toBe("10");
  });

  it("rejects settled, foreign, zero, excessive precision and blank reason without writes", async () => {
    const f = await fixture(); const input = f.input();
    const other = await db.user.create({ data: { email: "other@test.invalid", passwordHash: "x" } });
    await expect(cancelRecovery(db, other.id, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const change of [{ reason: "  " }, { amount: "0" }, { amount: "0.00001" }, { amount: "41" }]) await expect(f.api.recovery.cancel({ ...input, ...change })).rejects.toThrow();
    expect(await db.movement.count({ where: { source: "recovery_cancellation" } })).toBe(0);
    await f.api.recovery.settle({ recoveryId: f.recovery.id, amount: "40", accountToId: f.bank.id, clientMutationId: randomUUID() });
    await expect(f.api.recovery.cancel(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("preserves foreign budget reserves and shows a deficit without inventing an exchange", async () => {
    const f = await fixture("credit_expense", "USD");
    const before = await f.api.overview.get();
    const result = await f.api.recovery.cancel(f.input());
    const row = await db.movement.findUniqueOrThrow({ where: { id: result.adjustmentMovementId } });
    expect(row.bucketDelta?.toString()).toBe("-0.04");
    expect(row).toMatchObject({ reserveDelta: null, reserveCurrency: null });
    expect(row.fxRate?.toString()).toBe("1000");
    const after = await f.api.overview.get();
    expect(after.accounts).toEqual(before.accounts);
    expect(after.reconciliation.every((r) => r.isReconciled)).toBe(true);
  });
});

describe("cancellation budget and legacy boundaries", () => {
  it("does not manufacture payment coverage or free cash when no category funding exists", async () => {
    const f = await fixture("credit_expense", "ARS", false);
    const before = await f.api.overview.get();
    await f.api.recovery.cancel(f.input());
    const after = await f.api.overview.get();
    expect(after.accounts).toEqual(before.accounts);
    expect(after.toAssign).toEqual(before.toAssign);
    expect(after.buckets.find((b) => b.id === f.paymentBucket.id)?.available).toBe("0");
    expect(after.buckets.find((b) => b.id === f.category.id)?.available).toBe("-110");
    expect(after.reconciliation.every((r) => r.isReconciled)).toBe(true);
  });

  it("retains a legacy cancellation when the historical expense is later migrated to a contact", async () => {
    const f = await fixture("expense");
    const legacy = await db.movement.create({ data: {
      userId: f.user.id, type: "expense", accountFromId: f.bank.id, amountFrom: "100", currencyFrom: "ARS",
      bucketId: f.category.id, bucketDelta: "-60", aRecuperar: "40", sharedWith: "Legacy",
      occurredAt: new Date(), recoveries: { create: { userId: f.user.id, amount: "40", currency: "ARS" } },
    }, include: { recoveries: true } });
    const contact = await f.api.contact.create({ name: "Legacy" });
    const before = await f.api.overview.get();
    await f.api.recovery.cancel({ ...f.input(), recoveryId: legacy.recoveries[0].id });
    await migrateContactRecovery(db, f.user.id, { movementId: legacy.id, contactId: contact.id });
    expect((await f.api.contact.list()).find((c) => c.id === contact.id)?.balances).toEqual([]);
    expect((await f.api.contact.detail({ contactId: contact.id })).entries.at(-1)?.description).toContain("cancelación sin cobro");
    expect((await f.api.overview.get()).accounts).toEqual(before.accounts);
  });

  it("fails atomically when foreign category valuation is unavailable", async () => {
    const f = await fixture("credit_expense", "USD");
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: null } });
    await expect(f.api.recovery.cancel(f.input())).rejects.toThrow("Falta cotización");
    expect(await db.movement.count({ where: { source: "recovery_cancellation" } })).toBe(0);
    expect((await f.api.recovery.list()).find((r) => r.id === f.recovery.id)?.amount.toString()).toBe("40");
  });

  it("keeps existing coverage and exposes an excess rather than changing a paid card balance", async () => {
    const f = await fixture();
    await f.api.bucket.paymentCover({ bucketId: f.paymentBucket.id, amount: "40" });
    await f.api.movement.create({ type: "credit_payment", accountFromId: f.bank.id, accountToId: f.card.id, amount: "100" });
    const before = await f.api.overview.get();
    await f.api.recovery.cancel(f.input());
    const after = await f.api.overview.get();
    expect(after.accounts).toEqual(before.accounts);
    expect(after.toAssign).toEqual(before.toAssign);
    expect(after.buckets.find((b) => b.id === f.paymentBucket.id)?.available).toBe("40");
  });
});
