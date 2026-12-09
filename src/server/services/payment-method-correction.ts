import { assertNotNoncashReconciled } from "./noncash-reconciliation";
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { reasonInput } from "@/features/shared/validation";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { convertedCommitmentFor } from "./installment-commitments";
import { bucketAvailableFromSlices } from "./balances";

export const PAYMENT_CORRECTION = "payment_method_correction";
export const PAYMENT_RECOVERY_FUNDING = "payment_method_recovery";
const targetInput = z.object({ movementId: z.string().uuid(), cardId: z.string().uuid() });
export const paymentCorrectionInput = targetInput.extend({
  snapshot: z.string().length(64), reason: reasonInput, clientMutationId: z.string().uuid(),
}).strict();
const fail = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
type Db = Prisma.TransactionClient;

async function prepare(tx: Db, userId: string, input: z.infer<typeof targetInput>) {
  const movement = await tx.movement.findFirst({ where: { id: input.movementId, userId },
    include: { purchaseRefunds: true, accountFrom: true, bucket: true, installment: true, recoveries: {
      orderBy: { id: "asc" }, include: { settlementMovement: { include: { contactLedgerEntries: { include: { settlement: true } } } } },
    } } });
  if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado." });
  if (movement.purchaseRefunds.length) fail("La compra tiene reintegros; su medio de pago se conserva para auditoría.");
  if (movement.type !== "expense" || !movement.accountFrom || movement.accountFrom.type === "credit_card" ||
    movement.accountToId || movement.bucketFromId || movement.bucketToId || movement.parentMovementId || movement.installment ||
    !movement.amountFrom?.gt(0) || !movement.currencyFrom || !movement.bucket || movement.bucket.archivedAt ||
    movement.bucketCoveredDelta == null)
    fail("Sólo se corrige un gasto de cuenta real con financiación original verificable, sin cuotas ni correcciones previas.");
  if (movement.accountFrom!.archivedAt || movement.accountFrom!.currency !== movement.currencyFrom)
    fail("La cuenta original debe estar activa y conservar la moneda del gasto.");
  if (movement.bucketDelta?.gt(0) || movement.bucketCoveredDelta!.gt(0) || movement.bucketCoveredDelta!.abs().gt(new Decimal(movement.bucketDelta?.toString() ?? "0").abs()) ||
    movement.reserveDelta?.gt(0) || (movement.reserveDelta && !movement.reserveCurrency)) fail("La financiación original requiere revisión.");
  const card = await tx.account.findFirst({ where: { id: input.cardId, userId, type: "credit_card", archivedAt: null,
    currency: movement.currencyFrom! }, include: { paymentBucket: true } });
  if (!card?.paymentBucket || card.paymentBucket.archivedAt || card.paymentBucket.currency !== card.currency || card.paymentBucket.id === movement.bucketId)
    fail("Elegí una tarjeta propia activa en la misma moneda, con sobre de pago disponible.");
  const active = movement.recoveries.filter(r => r.settlementKind !== "reversed");
  if (active.some(r => r.status === "cancelled" || (r.status === "settled" && !["cash", "netting"].includes(r.settlementKind ?? "")) || r.userId !== userId || r.currency !== movement.currencyFrom) ||
    !active.reduce((sum, r) => sum.plus(r.amount.toString()), new Decimal(0)).equals(movement.aRecuperar?.toString() ?? "0"))
    fail("El historial de recuperos no coincide con el gasto; requiere revisión.");
  const receipts = active.filter(r => r.status === "settled" && r.settlementKind === "cash");
  for (const r of receipts) {
    const m = r.settlementMovement;
    if (!m || m.userId !== userId || m.type !== "income" || m.source !== "recovery" || m.currencyTo !== movement.currencyFrom ||
      !m.amountTo?.equals(r.amount) || m.contactLedgerEntries.some(e => e.settlement?.reversedAt))
      fail("El cobro relacionado no tiene trazabilidad suficiente.");
    // A cash-origin expense must not already have reserved this receipt.
    if (await tx.movement.count({ where: { userId, parentMovementId: m!.id, bucketToId: { not: null } } }))
      fail("El cobro ya tiene una reserva asociada; requiere revisión.");
  }
  if (new Set(receipts.map(r => r.settlementMovementId)).size !== receipts.length) fail("Hay cobros relacionados duplicados.");
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } });
  const fx = user.fxRateUsdArs?.toString() ?? null;
  const slices = await bucketSlicesFor(tx, card!.paymentBucketId!, userId);
  const ownSlices = { currency: card!.currency, firm: new Decimal(0), reserves: {} as Record<string, Decimal> };
  const add = (currency: string, amount: Decimal) => {
    if (currency === card!.currency) ownSlices.firm = ownSlices.firm.plus(amount);
    else ownSlices.reserves[currency] = (ownSlices.reserves[currency] ?? new Decimal(0)).plus(amount);
  };
  add(movement.bucket!.currency, new Decimal(movement.bucketCoveredDelta!.toString()).abs());
  if (movement.reserveCurrency) add(movement.reserveCurrency, new Decimal(movement.reserveDelta?.toString() ?? "0").abs());
  if (!fx && [...Object.values(slices.reserves), ...Object.values(ownSlices.reserves)].some(x => !x.isZero()))
    fail("Se necesita cotización para valorar la cobertura en otra moneda.");
  const ownCoverage = bucketAvailableFromSlices(card!.currency, [], ownSlices, fx);
  const coverage = bucketAvailableFromSlices(card!.currency, [], slices, fx);
  const debt = await accountBalanceFor(tx, card!.id, userId);
  const total = new Decimal(movement.amountFrom!.toString());
  const future = await convertedCommitmentFor(tx, userId, card!.id);
  let gap = Decimal.max(debt.plus(future).plus(total).minus(coverage).minus(ownCoverage), 0);
  const funding = receipts.map(r => {
    const amount = Decimal.min(r.amount.toString(), gap).toDecimalPlaces(4, Decimal.ROUND_DOWN);
    gap = gap.minus(amount);
    return { recoveryId: r.id, receiptId: r.settlementMovementId!, amount: amount.toString(),
      settlementIds: [...new Set(r.settlementMovement!.contactLedgerEntries.map(e => e.settlementId).filter((id): id is string => Boolean(id)))] };
  });
  const bankBalance = await accountBalanceFor(tx, movement.accountFromId!, userId);
  const snapshot = createHash("sha256").update(JSON.stringify({ movement, card, slices, fx, debt, bankBalance, funding }, (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex");
  return { movement, card: card!, funding, preview: {
    snapshot, movementId: movement.id, description: movement.description, currency: card!.currency,
    bank: { id: movement.accountFromId!, name: movement.accountFrom!.name, before: bankBalance.toString(), after: bankBalance.plus(total).toString() },
    card: { id: card!.id, name: card!.name, before: debt.toString(), after: debt.plus(total).toString() },
    total: total.toString(), ownAmount: total.minus(movement.aRecuperar?.toString() ?? "0").toString(),
    cashAlreadyReceived: receipts.reduce((sum, r) => sum.plus(r.amount.toString()), new Decimal(0)).toString(),
    ownCoverage: ownCoverage.toString(), receiptCoverage: funding.reduce((sum, f) => sum.plus(f.amount), new Decimal(0)).toString(),
    coverageAfter: coverage.plus(ownCoverage).plus(funding.reduce((sum, f) => sum.plus(f.amount), new Decimal(0))).toString(),
    remainingGap: gap.toString(), ownSlices: { firm: ownSlices.firm.toString(), reserves: Object.fromEntries(Object.entries(ownSlices.reserves).map(([k,v]) => [k,v.toString()])) },
  } };
}

export async function paymentCorrectionOptions(db: PrismaClient, userId: string, raw: unknown) {
  const { movementId } = z.object({ movementId: z.string().uuid() }).parse(raw);
  const movement = await db.movement.findFirst({ where: { id: movementId, userId }, select: { currencyFrom: true } });
  if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Gasto no encontrado." });
  return { cards: await db.account.findMany({ where: { userId, type: "credit_card", archivedAt: null, currency: movement.currencyFrom ?? undefined },
    select: { id: true, name: true, currency: true }, orderBy: { createdAt: "asc" } }) };
}
export async function previewPaymentCorrection(db: PrismaClient, userId: string, raw: unknown) {
  const input = targetInput.parse(raw);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    return (await prepare(tx, userId, input)).preview;
  });
}
export async function correctPaymentMethod(db: PrismaClient, userId: string, raw: unknown) {
  const input = paymentCorrectionInput.parse(raw);
  const request = { movementId: input.movementId, cardId: input.cardId, snapshot: input.snapshot, reason: input.reason };
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const previous = await tx.movement.findUnique({ where: { userId_clientMutationId: { userId, clientMutationId: input.clientMutationId } } });
    if (previous) {
      const receipt = previous.source === PAYMENT_CORRECTION && previous.notes ? JSON.parse(previous.notes) : null;
      if (!receipt || JSON.stringify(receipt.request) !== JSON.stringify(request)) throw new TRPCError({ code: "CONFLICT", message: "La clave corresponde a otra corrección." });
      return { id: previous.id, movementId: input.movementId };
    }
    const plan = await prepare(tx, userId, input);
    if (plan.preview.snapshot !== input.snapshot) throw new TRPCError({ code: "CONFLICT", message: "Los saldos o el gasto cambiaron. Revisá una nueva vista previa." });
    const m = plan.movement;
    await assertNotNoncashReconciled(tx, userId, m.id);
    const before = { type: m.type, accountFromId: m.accountFromId, accountToId: m.accountToId, amountFrom: m.amountFrom?.toString(),
      amountTo: m.amountTo?.toString() ?? null, currencyFrom: m.currencyFrom, currencyTo: m.currencyTo, bucketToId: m.bucketToId };
    const after = { type: "credit_expense" as const, accountFromId: null, amountFrom: null, currencyFrom: null,
      accountToId: plan.card.id, amountTo: m.amountFrom!, currencyTo: plan.card.currency, bucketToId: plan.card.paymentBucketId };
    // Preserve category deltas, covered provenance, date, principal, recoveries,
    // receipt notes and immutable contact ledger. Only the account legs change.
    await tx.movement.update({ where: { id: m.id }, data: after });
    const audit = await tx.movement.create({ data: { userId, type: "adjustment", source: PAYMENT_CORRECTION,
      clientMutationId: input.clientMutationId, occurredAt: new Date(), parentMovementId: m.id,
      description: `Corrección de medio de pago: ${input.reason}` } });
    const fundingMovements = [];
    for (const f of plan.funding) if (new Decimal(f.amount).gt(0)) {
      const row = await tx.movement.create({ data: { userId, type: "bucket_transfer", source: PAYMENT_RECOVERY_FUNDING,
        parentMovementId: f.receiptId, bucketToId: plan.card.paymentBucketId, bucketDelta: f.amount,
        occurredAt: audit.occurredAt, description: `Reserva de cobro por corrección: ${input.reason}`,
        notes: JSON.stringify({ correctionId: audit.id, ...f }) } });
      fundingMovements.push({ id: row.id, ...f });
    }
    await tx.movement.update({ where: { id: audit.id }, data: { notes: JSON.stringify({ request, before, after,
      preview: plan.preview, fundingMovements, recoveries: m.recoveries.map(r => ({ id: r.id, amount: r.amount.toString(), status: r.status, settlementKind: r.settlementKind, settlementMovementId: r.settlementMovementId })) }) } });
    return { id: audit.id, movementId: m.id };
  });
}
