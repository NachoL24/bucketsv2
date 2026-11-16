import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createCreditCard } from "@/server/services/credit-cards";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { settleRecovery } from "@/server/services/recoveries";
import { deleteMovement } from "@/server/services/movement-delete";
import { createPurchaseRefund } from "@/server/services/purchase-refunds";
import { previewPaymentRelease } from "@/server/services/payment-reserve-release";
import { previewCardPayment, applyCardPayment } from "@/server/services/card-payment";
import { paymentWithdrawExcess } from "@/server/services/payment-bucket";
import { convertedCommitmentFor } from "@/server/services/installment-commitments";
import { handleToolCall } from "@/server/mcp/tools";
import { convertExpenseToInstallments, convertExpenseInput } from "./installment-conversion";
import { confirmInstallment, listSeries, changeSeries, changeInstallmentDate } from "./installments";
import { installmentsHandlers } from "./installments-handlers";
import { financialReports } from "./reports";
import { accountHandlers } from "./account-handlers";
import { correctClassification } from "./rules";

let userId: string, cardId: string, bucketId: string, paymentBucketId: string, accountId: string;
beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "conversion@example.test", passwordHash: "x" } })).id;
  const card = await createCreditCard(db, userId, { name: "Synthetic Visa", currency: "ARS" });
  cardId = card.account.id;
  paymentBucketId = card.account.paymentBucketId!;
  bucketId = (await db.bucket.create({ data: { userId, name: "Synthetic Salud", currency: "ARS" } })).id;
  accountId = (await db.account.create({ data: { userId, type: "bank", currency: "ARS", name: "Synthetic bank" } })).id;
  await db.bucketPeriod.create({ data: { bucketId, periodStart: new Date("2026-11-01"), sourceCurrency: "ARS", allocated: "100000" } });
});

async function purchase(total = "103000", shared = true) {
  return createMovement(db, userId, {
    type: "credit_expense", ruleMode: "bypass", accountToId: cardId, bucketId,
    amountTo: total, description: "Synthetic PSA", occurredAt: "2026-11-15T15:00:00Z",
    ...(shared ? { bucketAmount: "51500", sharedWith: "Synthetic Cami" } : {}),
  });
}
function request(movementId: string, expectedTotal = "103000") {
  return { movementId, expectedTotal, clientMutationId: randomUUID(), reason: "Corregir compra cargada por total",
    dueDates: ["2026-11-30", "2026-12-30", "2027-01-30"] };
}
async function preservedState(movementId: string) {
  return {
    purchase: await db.movement.findUniqueOrThrow({ where: { id: movementId } }),
    recoveries: await db.recovery.findMany({ orderBy: { id: "asc" } }),
    ledger: await db.contactLedgerEntry.findMany({ orderBy: { sequence: "asc" } }),
    receipts: await db.movement.findMany({ where: { source: "recovery" }, orderBy: { id: "asc" } }),
    category: await bucketSlicesFor(db, bucketId, userId),
    reserve: await bucketSlicesFor(db, paymentBucketId, userId),
    periods: await db.bucketPeriod.findMany({ orderBy: { id: "asc" } }),
  };
}
async function series() { return (await listSeries(db, userId)).series[0]; }

describe("audited conversion of an existing purchase", () => {
  it.each(["0", "10000", "51500"])("preserves original recovery and immutable history with %s already collected", async (collected) => {
    const p = await purchase();
    if (collected !== "0") {
      const recovery = await db.recovery.findFirstOrThrow();
      await settleRecovery(db, userId, { recoveryId: recovery.id, amount: collected, accountToId: accountId, clientMutationId: randomUUID() });
    }
    const before = await preservedState(p.id);
    const result = await convertExpenseToInstallments(db, userId, request(p.id));
    expect(await preservedState(p.id)).toEqual(before);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("34333.33");
    const s = await series();
    expect(s.id).toBe(result.id);
    expect(s.items.map((i) => i.amount)).toEqual(["34333.33", "34333.33", "34333.34"]);
    expect(s.items.map((i) => i.dueDate)).toEqual(["2026-11-30", "2026-12-30", "2027-01-30"]);
    expect(s.items.map((i) => i.status)).toEqual(["confirmed", "planned", "planned"]);
    expect(s.items[0].movementId).toBe(p.id);
    expect(s.remaining).toBe("68666.67");
    expect(s.events).toHaveLength(1);
    expect(s.events[0].detail).toMatchObject({ actorUserId: userId, currentCharge: "34333.33", deferredAmount: "68666.67",
      original: { amount: "103000", aRecuperar: "51500" }, reservePolicy: "preserve_for_total_commitment" });
    const deferral = await db.movement.findUniqueOrThrow({ where: { id: result.deferralMovementId } });
    expect(deferral).toMatchObject({ type: "adjustment", source: "installment_deferral", accountFromId: cardId, accountToId: null,
      bucketId: null, bucketToId: null, bucketDelta: null, aRecuperar: null, occurredAt: p.occurredAt });
  });

  it("reconciles the motivating aggregate debt without touching other purchases", async () => {
    const background = await purchase("589752.18", false);
    const p = await purchase();
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("692752.18");
    await convertExpenseToInstallments(db, userId, request(p.id));
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("624085.51");
    expect(await db.movement.findUnique({ where: { id: background.id } })).toEqual(background);
  });

  it("retries concurrently once, including after a later date change, and rejects changed requests or keys", async () => {
    const p = await purchase(); const input = request(p.id);
    const results = await Promise.all(Array.from({ length: 4 }, () => convertExpenseToInstallments(db, userId, input)));
    expect(results.every((r) => r.id === results[0].id)).toBe(true);
    const s = await series();
    await changeInstallmentDate(db, userId, { id: s.items[1].id, dueDate: "2026-12-31", reason: "Cambio de cierre" });
    expect(await convertExpenseToInstallments(db, userId, input)).toEqual(results[0]);
    await expect(convertExpenseToInstallments(db, userId, { ...input, reason: "Otra razón" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(convertExpenseToInstallments(db, userId, { ...input, clientMutationId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.installmentSeries.count()).toBe(1);
    expect(await db.movement.count({ where: { source: "installment_deferral" } })).toBe(1);
  });

  it("serializes competing conversion keys for the same purchase", async () => {
    const p = await purchase();
    const results = await Promise.allSettled([convertExpenseToInstallments(db, userId, request(p.id)), convertExpenseToInstallments(db, userId, request(p.id))]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.installmentEvent.count()).toBe(1);
  });

  it("posts future debt exactly once with no repeated budget, recovery or spending", async () => {
    const p = await purchase(); await convertExpenseToInstallments(db, userId, request(p.id));
    const before = await preservedState(p.id); const s = await series();
    const reportsBefore = await financialReports(db, userId, { start: "2026-11-01", end: "2027-02-01" });
    const posted = await Promise.all([confirmInstallment(db, userId, { id: s.items[1].id }), confirmInstallment(db, userId, { id: s.items[1].id })]);
    expect(posted[0]).toEqual(posted[1]);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("68666.66");
    expect((await convertedCommitmentFor(db, userId, cardId)).toString()).toBe("34333.34");
    await confirmInstallment(db, userId, { id: s.items[2].id });
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("103000");
    expect((await series()).remaining).toBe("0");
    expect(await preservedState(p.id)).toEqual(before);
    const reportsAfter = await financialReports(db, userId, { start: "2026-11-01", end: "2027-02-01" });
    expect(reportsAfter.monthly).toEqual(reportsBefore.monthly);
    expect(await db.movement.count({ where: { type: "credit_expense" } })).toBe(1);
    expect((await db.movement.findUniqueOrThrow({ where: { id: posted[0].movementId } })).occurredAt.toISOString()).toBe("2026-12-30T03:00:00.000Z");
    await expect(confirmInstallment(db, userId, { id: s.items[1].id, occurredAt: "2026-12-29T00:00:00Z" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps reserves for future commitments and allocates a later collection against total liability", async () => {
    const p = await purchase(); await convertExpenseToInstallments(db, userId, request(p.id));
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("51500");
    await expect(paymentWithdrawExcess(db, userId, { bucketId: paymentBucketId, amount: "1" })).rejects.toThrow("excedente");
    const recovery = await db.recovery.findFirstOrThrow();
    const receipt = await settleRecovery(db, userId, { recoveryId: recovery.id, amount: "51500", accountToId: accountId, clientMutationId: randomUUID() });
    expect(receipt.reservedAmount).toBe("51500");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("103000");
    await expect(paymentWithdrawExcess(db, userId, { bucketId: paymentBucketId, amount: "1" })).rejects.toThrow("excedente");
  });

  it("serializes conversion with a partial collection", async () => {
    const p = await purchase(); const recovery = await db.recovery.findFirstOrThrow();
    await Promise.all([
      convertExpenseToInstallments(db, userId, request(p.id)),
      settleRecovery(db, userId, { recoveryId: recovery.id, amount: "10000", accountToId: accountId, clientMutationId: randomUUID() }),
    ]);
    expect((await db.recovery.findUniqueOrThrow({ where: { id: recovery.id } })).amount.toString()).toBe("41500");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("61500");
    expect((await db.contactLedgerEntry.aggregate({ _sum: { amount: true } }))._sum.amount?.toString()).toBe("41500");
  });

  it("rolls back all rows if audit persistence fails and permits a clean retry", async () => {
    const p = await purchase(); const input = request(p.id); const before = await preservedState(p.id);
    const failing = new Proxy(db, { get(target, key, receiver) {
      if (key !== "$transaction") return Reflect.get(target, key, receiver);
      return (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => db.$transaction((tx) => run(new Proxy(tx, {
        get(transaction, prop) {
          if (prop === "installmentEvent") return { ...transaction.installmentEvent, create: async () => { throw new Error("synthetic audit failure"); } };
          return Reflect.get(transaction, prop);
        },
      })));
    } }) as PrismaClient;
    await expect(convertExpenseToInstallments(failing, userId, input)).rejects.toThrow("synthetic audit failure");
    expect(await db.installmentSeries.count()).toBe(0);
    expect(await db.installment.count()).toBe(0);
    expect(await db.movement.count()).toBe(1);
    expect(await preservedState(p.id)).toEqual(before);
    await convertExpenseToInstallments(db, userId, input);
    expect(await db.installmentSeries.count()).toBe(1);
  });

  it("exposes the same authorized contract through feature API and MCP", async () => {
    const p = await purchase(); const input = request(p.id);
    await expect(handleToolCall(db, userId, "convert_expense_to_installments", input, ["buckets:read"])).rejects.toThrow("buckets:write");
    const result = await handleToolCall(db, userId, "convert_expense_to_installments", input, ["buckets:write"]);
    expect(await installmentsHandlers(db, userId).installmentConvert(input)).toEqual(result);
    expect((await handleToolCall(db, userId, "list_installment_series", {}, ["buckets:read"])).series[0].id).toBe(result.id);
    const s = await series();
    await handleToolCall(db, userId, "confirm_installment", { id: s.items[1].id }, ["buckets:write"]);
    const other = (await db.user.create({ data: { email: "other-conversion@example.test", passwordHash: "x" } })).id;
    await expect(convertExpenseToInstallments(db, other, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(confirmInstallment(db, other, { id: s.items[2].id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listSeries(db, other)).series).toEqual([]);
  });

  it("blocks destructive changes, cancellation and duplicate linking of converted purchases", async () => {
    const p = await purchase(); const result = await convertExpenseToInstallments(db, userId, request(p.id)); const s = await series();
    const future = await confirmInstallment(db, userId, { id: s.items[1].id });
    for (const id of [p.id, result.deferralMovementId, future.movementId])
      await expect(deleteMovement(db, userId, id)).rejects.toThrow();
    await expect(db.movement.delete({ where: { id: result.deferralMovementId } })).rejects.toThrow();
    await expect(changeSeries(db, userId, { id: s.id, reason: "Cancelar" })).rejects.toThrow("reversión");
    await expect(correctClassification(db, userId, { movementId: p.id, bucketId, reason: "Cambiar" })).rejects.toThrow("cuotas");
    await expect(confirmInstallment(db, userId, { id: s.items[2].id, existingMovementId: p.id })).rejects.toThrow("vincular");
    await changeSeries(db, userId, { id: s.id, dueDate: "2027-01-01", reason: "Adelantar" });
    expect((await series()).remaining).toBe("34333.34");
  });

  it("cannot archive a card after paying only the first installment", async () => {
    const p = await purchase(); await convertExpenseToInstallments(db, userId, request(p.id));
    await createMovement(db, userId, { type: "credit_payment", accountFromId: accountId, accountToId: cardId, amount: "34333.33" });
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("0");
    await expect(accountHandlers(db, userId).accountArchive({ id: cardId })).rejects.toThrow("saldo pendiente");
    await expect(handleToolCall(db, userId, "archive_account", { id: cardId })).rejects.toThrow("saldo pendiente");
  });

  it("preserves cross-currency slices and unfunded consumption", async () => {
    await db.bucketPeriod.deleteMany();
    await db.bucketPeriod.create({ data: { bucketId, periodStart: new Date("2026-11-01"), sourceCurrency: "USD", allocated: "20", indicativeRate: "1000" } });
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1000" } });
    const p = await purchase(); const before = await preservedState(p.id);
    await convertExpenseToInstallments(db, userId, request(p.id));
    await confirmInstallment(db, userId, { id: (await series()).items[1].id });
    expect(await preservedState(p.id)).toEqual(before);
    expect(before.purchase.reserveCurrency).toBe("USD");
    expect(before.purchase.reserveDelta?.toString()).toBe("-20");
  });

  it("cannot archive a prepaid card while converted installments are still planned", async () => {
    const p = await purchase("90000", false);
    await convertExpenseToInstallments(db, userId, request(p.id, "90000"));
    await createMovement(db, userId, { type: "credit_payment", accountFromId: accountId, accountToId: cardId, amount: "90000" });
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("-60000");
    expect((await convertedCommitmentFor(db, userId, cardId)).toString()).toBe("60000");
    await expect(accountHandlers(db, userId).accountArchive({ id: cardId })).rejects.toThrow("cuotas futuras");
    for (const item of (await series()).items.slice(1)) await confirmInstallment(db, userId, { id: item.id });
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("0");
    await expect(accountHandlers(db, userId).accountArchive({ id: cardId })).resolves.toEqual({ id: cardId });
  });

  it("retains foreign backing in both reviewed reserve release and card payment", async () => {
    await db.bucketPeriod.deleteMany();
    await db.bucketPeriod.create({ data: { bucketId, periodStart: new Date("2026-11-01"), sourceCurrency: "USD", allocated: "100", indicativeRate: "1000" } });
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1000" } });
    await createMovement(db, userId, { type: "income", accountToId: accountId, amountTo: "200000" });
    const p = await purchase();
    await convertExpenseToInstallments(db, userId, request(p.id));
    const release = await previewPaymentRelease(db, userId, { bucketId: paymentBucketId, sourceCurrency: "USD" });
    expect(release.maxRelease).toBe("0");
    expect(release.futureCommitment).toBe("68666.67");
    const input = { accountFromId: accountId, accountToId: cardId, amount: "34333.33", occurredAt: "2026-11-30T15:00:00Z", useFreeFunds: true, releaseExcess: true };
    const preview = await previewCardPayment(db, userId, input);
    expect(preview.release).toBe("0");
    expect(preview.after.debt).toBe("0");
    await applyCardPayment(db, userId, { ...input, previewToken: preview.previewToken, clientMutationId: randomUUID() });
    expect((await bucketSlicesFor(db, paymentBucketId)).reserves.USD.toString()).toBe("51.5");
    expect((await convertedCommitmentFor(db, userId, cardId)).toString()).toBe("68666.67");
  });

  it.each(["before", "after"])("rejects unsupported merchant refunds %s conversion", async (when) => {
    const p = await purchase();
    const refund = { purchaseId: p.id, amount: "1000", contactAmount: "500", occurredAt: "2026-11-16T15:00:00Z", description: "Synthetic refund", clientMutationId: randomUUID() };
    if (when === "before") {
      await createPurchaseRefund(db, userId, refund);
      await expect(convertExpenseToInstallments(db, userId, request(p.id))).rejects.toThrow("reintegros");
      expect(await db.installmentSeries.count()).toBe(0);
    } else {
      await convertExpenseToInstallments(db, userId, request(p.id));
      await expect(createPurchaseRefund(db, userId, refund)).rejects.toThrow("reversión contable");
      expect(await db.movement.count({ where: { type: "purchase_refund" } })).toBe(0);
    }
  });

  it.each(["wrong-total", "archived", "legacy", "non-card", "sub-cent"])("rejects unsupported state %s without writes", async (state) => {
    const p = await purchase(); const input = request(p.id);
    if (state === "wrong-total") input.expectedTotal = "103001";
    if (state === "archived") await db.account.update({ where: { id: cardId }, data: { archivedAt: new Date() } });
    if (state === "legacy") await db.movement.update({ where: { id: p.id }, data: { bucketCoveredDelta: null } });
    if (state === "non-card") await db.movement.update({ where: { id: p.id }, data: { type: "income" } });
    if (state === "sub-cent") input.expectedTotal = "103000.001";
    await expect(convertExpenseToInstallments(db, userId, input)).rejects.toThrow();
    expect(await db.installmentSeries.count()).toBe(0);
    expect(await db.movement.count()).toBe(1);
  });

  it("validates exact dates and tiny amounts without changing ordinary four-decimal series", async () => {
    const p = await purchase("0.02", false); const input = request(p.id, "0.02");
    await expect(convertExpenseToInstallments(db, userId, input)).rejects.toThrow("centavos");
    for (const dueDates of [["2026-02-30", "2026-03-30"], ["2026-12-01", "2026-11-01"], ["2026-11-01", "2026-11-01"], ["2026-11-01"]])
      expect(convertExpenseInput.safeParse({ ...input, dueDates }).success).toBe(false);
    const p2 = await purchase("0.04", false);
    await convertExpenseToInstallments(db, userId, request(p2.id, "0.04"));
    expect((await series()).items.map((i) => i.amount)).toEqual(["0.01", "0.01", "0.02"]);
  });
});
