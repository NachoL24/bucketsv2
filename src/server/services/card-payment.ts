import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { money } from "@/lib/money";
import { CARD_PAYMENT, CARD_PAYMENT_REVERSAL, CARD_PAYMENT_FX_LINK, cardPaymentPreviewInput, cardPaymentApplyInput, type CardPaymentInput } from "@/lib/card-payment";
import { withBudgetLock } from "./budget-lock";
import { getOverview } from "./overview";
import { convertedCommitmentFor } from "./installment-commitments";
import { paymentReserveCoverage } from "./payment-reserve-coverage";
import { allocateExchange, previewExchangeAllocation, reverseExchangeAllocation, exchangeAllocationUsage } from "./fx-allocation";

const fail = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const positive = (value: Decimal.Value) => Decimal.max(value, 0);
function selection(bucketId: string, amountFrom: string) { return [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom }]; }

async function prepare(tx: Prisma.TransactionClient, userId: string, input: CardPaymentInput) {
  // Archive paths also lock these rows. Keep the account -> bucket lock order.
  await tx.$queryRaw`SELECT id FROM accounts WHERE user_id = ${userId}::uuid AND id IN (${input.accountFromId}::uuid, ${input.accountToId}::uuid) ORDER BY id FOR UPDATE`;
  const overview = await getOverview(tx, userId);
  const account = overview.accounts.find(a => a.id === input.accountFromId && a.type !== "credit_card");
  const card = overview.accounts.find(a => a.id === input.accountToId && a.type === "credit_card");
  const bucket = overview.buckets.find(b => b.id === card?.paymentBucketId);
  if (!account || !card || !bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta o reserva de tarjeta activa no encontrada." });
  await tx.$queryRaw`SELECT id FROM buckets WHERE user_id = ${userId}::uuid AND id = ${bucket.id}::uuid FOR UPDATE`;
  const active = await tx.bucket.findFirst({ where: { id: bucket.id, userId, archivedAt: null } });
  if (!active) fail("La reserva fue archivada. Revisá la tarjeta.");
  if (account.currency !== card.currency || bucket.currency !== card.currency) fail("Elegí una cuenta en la moneda del pago y de la tarjeta.");
  const currency = card.currency, sourceCurrency = currency === "ARS" ? "USD" as const : "ARS" as const;
  const free = money(overview.toAssign.find(r => r.currency === currency)?.amount ?? "0");
  const foreignFree = money(overview.toAssign.find(r => r.currency === sourceCurrency)?.amount ?? "0");
  const reserved = money(bucket.reserves[sourceCurrency] ?? "0");
  let convertedFrom = money(0), convertedTo = money(0);
  let exchange = null;
  if (input.exchange) {
    const fx = await previewExchangeAllocation(tx, userId, { exchangeId: input.exchange.id, selections: selection(bucket.id, input.exchange.amountFrom) });
    if (fx.exchange.currencyFrom !== sourceCurrency || fx.exchange.currencyTo !== currency) fail("El cambio debe recibir la moneda del pago.");
    convertedFrom = money(fx.plan.selectedFrom); convertedTo = money(fx.plan.selectedTo);
    exchange = { ...fx.exchange, convertedFrom: convertedFrom.toString(), convertedTo: convertedTo.toString(),
      netRate: money(fx.exchange.amountTo).div(fx.exchange.amountFrom).toString() };
  }
  const firmAfterFx = money(bucket.firm).plus(convertedTo);
  // An allocation consumes existing free destination currency; it never adds cash.
  const freeAfterFx = free.minus(convertedTo);
  const cover = input.useFreeFunds ? Decimal.min(positive(money(input.amount).minus(firmAfterFx)), positive(freeAfterFx)) : money(0);
  const firm = firmAfterFx.plus(cover).minus(input.amount);
  const debt = money(card.balance).minus(input.amount);
  const future = await convertedCommitmentFor(tx, userId, card.id);
  const remainingForeign = reserved.minus(convertedFrom);
  const coverage = paymentReserveCoverage({ currency, sourceCurrency, debt: debt.plus(future).toString(), firm: firm.toString(), reserved: remainingForeign.toString(), fxRateUsdArs: overview.fxRateUsdArs });
  const release = input.releaseExcess ? positive(money(coverage.maxRelease).minus(input.keepForeign)) : money(0);
  const afterCoverage = paymentReserveCoverage({ ...coverage, reserved: remainingForeign.minus(release).toString() });
  const beforeCoverage = paymentReserveCoverage({ currency, sourceCurrency, debt: money(card.balance).plus(future).toString(), firm: bucket.firm, reserved: reserved.toString(), fxRateUsdArs: overview.fxRateUsdArs });
  const state = {
    userId, account: { id: account.id, name: account.name }, card: { id: card.id, name: card.name }, bucketId: bucket.id,
    currency, sourceCurrency, fxRateUsdArs: overview.fxRateUsdArs, exchange,
    before: { account: account.balance, debt: card.balance, firm: bucket.firm, foreign: reserved.toString(), free: free.toString(), foreignFree: foreignFree.toString(), coverage: beforeCoverage.coverage },
    after: { account: money(account.balance).minus(input.amount).toString(), debt: debt.toString(), firm: firm.toString(), foreign: afterCoverage.reserved,
      free: freeAfterFx.minus(cover).toString(), foreignFree: foreignFree.plus(convertedFrom).plus(release).toString(), coverage: afterCoverage.coverage },
    cover: cover.toString(), release: release.toString(), maxRelease: coverage.maxRelease,
    budgetShortfall: positive(firm.neg()).toString(),
    remainingCoverageGap: afterCoverage.coverage === null ? null : positive(positive(debt.plus(future)).minus(afterCoverage.coverage)).toString(),
    insufficientAccount: money(account.balance).lt(input.amount),
  };
  return { ...state, previewToken: hash({ version: 1, input, state }) };
}
export type CardPaymentPreview = Awaited<ReturnType<typeof prepare>>;
export type CardPaymentResult = { movementId: string; preview: CardPaymentPreview; reversed: boolean };

type Receipt = { version: 1; signature: string; result: CardPaymentResult; childIds: string[]; fxAllocationId: string | null };
function receipt(notes: string | null): Receipt {
  try { const value = JSON.parse(notes ?? ""); if (value.version === 1 && value.result && value.signature && Array.isArray(value.childIds)) return value; } catch { /* Invalid or unrelated receipt. */ }
  throw new TRPCError({ code: "CONFLICT", message: "El recibo no corresponde a este pago." });
}

export async function previewCardPayment(db: PrismaClient, userId: string, raw: unknown) {
  const input = cardPaymentPreviewInput.parse(raw);
  return withBudgetLock(db, userId, tx => prepare(tx, userId, input));
}

export async function cardPaymentExchanges(db: PrismaClient, userId: string, raw: unknown) {
  const { cardId } = z.object({ cardId: z.string().uuid() }).parse(raw);
  const card = await db.account.findFirst({ where: { id: cardId, userId, type: "credit_card", archivedAt: null } });
  if (!card) throw new TRPCError({ code: "NOT_FOUND", message: "Tarjeta no encontrada." });
  const rows = await db.movement.findMany({ where: { userId, type: "exchange", currencyTo: card.currency, accountFromId: { not: null }, accountToId: { not: null } }, orderBy: { occurredAt: "desc" },
    include: { fxAllocations: { where: { userId } }, bucketAllocations: { where: { userId, type: "bucket_exchange" } } } });
  const candidates = rows.map(row => {
    const usage = exchangeAllocationUsage(row, row.fxAllocations, row.bucketAllocations);
    return { id: row.id, description: row.description, occurredAt: row.occurredAt.toISOString(), currencyFrom: row.currencyFrom!,
      currencyTo: row.currencyTo!, amountFrom: row.amountFrom!.toString(), amountTo: row.amountTo!.toString(),
      remainingFrom: money(row.amountFrom!.toString()).minus(usage.usedFrom).toString() };
  });
  return candidates.filter(row => money(row.remainingFrom).gt(0));
}

export async function applyCardPayment(db: PrismaClient, userId: string, raw: unknown): Promise<CardPaymentResult> {
  const input = cardPaymentApplyInput.parse(raw);
  const request = cardPaymentPreviewInput.parse(input);
  const signature = hash({ ...request, previewToken: input.previewToken });
  return withBudgetLock(db, userId, async tx => {
    const existing = await tx.movement.findUnique({ where: { userId_clientMutationId: { userId, clientMutationId: input.clientMutationId } } });
    if (existing) {
      if (existing.source !== CARD_PAYMENT) throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento corresponde a otro movimiento." });
      const previous = receipt(existing.notes);
      if (previous.signature !== signature) throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento corresponde a otro pago." });
      return previous.result;
    }
    const preview = await prepare(tx, userId, request);
    if (preview.previewToken !== input.previewToken) throw new TRPCError({ code: "CONFLICT", message: "Los saldos o la cotización cambiaron. Revisá el pago de nuevo." });
    const payment = await tx.movement.create({ data: {
      userId, clientMutationId: input.clientMutationId, type: "credit_payment", source: CARD_PAYMENT,
      occurredAt: new Date(input.occurredAt), accountFromId: input.accountFromId, accountToId: input.accountToId,
      amountFrom: input.amount, amountTo: input.amount, currencyFrom: preview.currency, currencyTo: preview.currency,
      bucketFromId: preview.bucketId, description: "Pago registrado de tarjeta",
    } });
    let fxAllocationId: string | null = null;
    const childIds: string[] = [];
    if (input.exchange) {
      const fx = await allocateExchange(tx, userId, { exchangeId: input.exchange.id, requestId: payment.id, selections: selection(preview.bucketId, input.exchange.amountFrom) });
      fxAllocationId = fx.id;
      const link = await tx.movement.create({ data: { userId, parentMovementId: payment.id, type: "bucket_transfer", source: CARD_PAYMENT_FX_LINK, occurredAt: payment.occurredAt, notes: fx.id, description: "Cambio vinculado al pago" } });
      childIds.push(link.id);
    }
    if (money(preview.cover).gt(0)) {
      const cover = await tx.movement.create({ data: { userId, parentMovementId: payment.id, type: "bucket_transfer", source: CARD_PAYMENT, occurredAt: payment.occurredAt,
        bucketToId: preview.bucketId, bucketDelta: preview.cover, description: "Fondos libres asignados al pago" } });
      childIds.push(cover.id);
    }
    if (money(preview.release).gt(0)) {
      const release = await tx.movement.create({ data: { userId, parentMovementId: payment.id, type: "bucket_transfer", source: CARD_PAYMENT, occurredAt: payment.occurredAt,
        bucketId: preview.bucketId, bucketDelta: "0", reserveCurrency: preview.sourceCurrency, reserveDelta: money(preview.release).neg().toString(), description: "Excedente extranjero liberado al registrar pago" } });
      childIds.push(release.id);
    }
    const result = { movementId: payment.id, preview, reversed: false };
    const audit: Receipt = { version: 1, signature, result, childIds, fxAllocationId };
    await tx.movement.update({ where: { id: payment.id }, data: { notes: JSON.stringify(audit) } });
    return result;
  });
}

/** Compensate all legs together; never delete a payment or repeat its children. */
export async function reverseCardPayment(db: PrismaClient, userId: string, raw: unknown) {
  const { movementId } = z.object({ movementId: z.string().uuid() }).parse(raw);
  return withBudgetLock(db, userId, async tx => {
    const payment = await tx.movement.findFirst({ where: { id: movementId, userId, source: CARD_PAYMENT, type: "credit_payment" } });
    if (!payment) throw new TRPCError({ code: "NOT_FOUND", message: "Pago no encontrado." });
    const audit = receipt(payment.notes);
    if (audit.result.reversed) return audit.result;
    const children = await tx.movement.findMany({ where: { userId, parentMovementId: payment.id, id: { in: audit.childIds } } });
    if (children.length !== audit.childIds.length) fail("El historial del pago está incompleto.");
    await tx.$queryRaw`SELECT id FROM accounts WHERE user_id = ${userId}::uuid AND id IN (${payment.accountFromId}::uuid, ${payment.accountToId}::uuid) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM buckets WHERE user_id = ${userId}::uuid AND id = ${payment.bucketFromId}::uuid FOR UPDATE`;
    const overview = await getOverview(tx, userId);
    const p = audit.result.preview;
    if (!overview.accounts.some(a => a.id === payment.accountFromId) || !overview.accounts.some(a => a.id === payment.accountToId)) fail("Reactivá las cuentas antes de revertir el pago.");
    const restoredForeignFree = money(overview.toAssign.find(r => r.currency === p.sourceCurrency)?.amount ?? "0").minus(p.release).minus(p.exchange?.convertedFrom ?? "0");
    if (restoredForeignFree.lt(Decimal.min(p.before.foreignFree, 0))) fail("El excedente liberado ya fue asignado. Reponé fondos libres antes de revertir.");
    const bucket = overview.buckets.find(b => b.id === p.bucketId);
    if (!bucket) return fail("Reactivá la reserva antes de revertir.");
    const restoredFirm = money(bucket.firm).plus(payment.amountFrom!.toString()).minus(p.cover).minus(p.exchange?.convertedTo ?? "0");
    if (restoredFirm.lt(Decimal.min(p.before.firm, 0))) fail("La reserva ya fue utilizada. Reponela antes de revertir el pago.");
    await tx.movement.create({ data: {
      userId, parentMovementId: payment.id, type: "credit_payment", source: CARD_PAYMENT_REVERSAL, occurredAt: new Date(),
      accountFromId: payment.accountFromId, accountToId: payment.accountToId, bucketFromId: payment.bucketFromId,
      currencyFrom: payment.currencyFrom, currencyTo: payment.currencyTo,
      amountFrom: money(payment.amountFrom!.toString()).neg().toString(), amountTo: money(payment.amountTo!.toString()).neg().toString(),
      description: "Reversión de registro de pago (sin transacción bancaria)",
    } });
    for (const child of children.filter(c => c.source === CARD_PAYMENT)) {
      await tx.movement.create({ data: { userId, parentMovementId: payment.id, type: "bucket_transfer", source: CARD_PAYMENT_REVERSAL, occurredAt: new Date(),
        bucketId: child.bucketId, bucketToId: child.bucketToId, bucketFromId: child.bucketFromId,
        bucketDelta: child.bucketDelta === null ? null : money(child.bucketDelta.toString()).neg().toString(),
        reserveCurrency: child.reserveCurrency, reserveDelta: child.reserveDelta === null ? null : money(child.reserveDelta.toString()).neg().toString(),
        description: "Reversión de ajuste del pago" } });
    }
    if (audit.fxAllocationId) await reverseExchangeAllocation(tx, userId, audit.fxAllocationId, payment.id);
    audit.result.reversed = true;
    await tx.movement.update({ where: { id: payment.id }, data: { notes: JSON.stringify(audit) } });
    return audit.result;
  });
}
