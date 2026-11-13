import { CARD_PAYMENT_FX_LINK } from "@/lib/card-payment";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { money } from "@/lib/money";
import { planFxAllocation, type FxSelection } from "@/lib/fx-allocation";
import { bucketSlicesFor } from "./bucket-queries";
import { getOverview } from "./overview";

type Db = PrismaClient | Prisma.TransactionClient;
const fail = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };

/** Shared cap calculation for previews and the explicit exchange picker. */
export function exchangeAllocationUsage(
  exchange: { amountFrom: { toString(): string } | null; amountTo: { toString(): string } | null; bucketDelta: unknown; reserveDelta: unknown },
  receipts: Array<{ reversedAt: Date | null; movementIds: string[]; reversalIds: string[] }>,
  children: Array<{ id: string; amountFrom: { toString(): string } | null; amountTo: { toString(): string } | null }>,
) {
  const reversed = new Set(receipts.filter(r => r.reversedAt).flatMap(r => [...r.movementIds, ...r.reversalIds]));
  const active = children.filter(c => !reversed.has(c.id));
  let usedFrom = active.reduce((s, c) => s.plus(c.amountFrom?.toString() ?? "0"), money(0));
  let usedTo = active.reduce((s, c) => s.plus(c.amountTo?.toString() ?? "0"), money(0));
  // Older marked exchanges already converted their complete account legs.
  if (exchange.bucketDelta != null || exchange.reserveDelta != null) {
    usedFrom = money(exchange.amountFrom!.toString()); usedTo = money(exchange.amountTo!.toString());
  }
  return { usedFrom, usedTo };
}

async function context(db: Db, userId: string, exchangeId: string) {
  const exchange = await db.movement.findFirst({ where: { id: exchangeId, userId, type: "exchange" } });
  if (!exchange || !exchange.accountFromId || !exchange.accountToId || !exchange.currencyFrom || !exchange.currencyTo) throw new TRPCError({ code: "NOT_FOUND", message: "Cambio real no encontrado." });
  const [rawBuckets, cards, receipts, children, overview] = await Promise.all([
    db.bucket.findMany({ where: { userId, archivedAt: null } }),
    db.account.findMany({ where: { userId, paymentBucketId: { not: null } }, select: { paymentBucketId: true } }),
    db.fxAllocation.findMany({ where: { userId, exchangeId }, orderBy: { createdAt: "asc" } }),
    db.movement.findMany({ where: { userId, parentMovementId: exchangeId, type: "bucket_exchange" } }),
    getOverview(db, userId),
  ]);
  const { usedFrom, usedTo } = exchangeAllocationUsage(exchange, receipts, children);
  const buckets = await Promise.all(rawBuckets.map(async b => {
    const slices = await bucketSlicesFor(db, b.id, userId);
    return { id: b.id, name: b.name, currency: b.currency, firm: slices.firm.toString(),
      reserves: Object.fromEntries(Object.entries(slices.reserves).map(([ccy, value]) => [ccy, value.toString()])),
      isPaymentBucket: cards.some(c => c.paymentBucketId === b.id) };
  }));
  return {
    exchange: { id: exchange.id, currencyFrom: exchange.currencyFrom, currencyTo: exchange.currencyTo,
      amountFrom: exchange.amountFrom!.toString(), amountTo: exchange.amountTo!.toString(),
      usedFrom: usedFrom.toString(), usedTo: usedTo.toString() },
    buckets, toAssign: overview.toAssign,
    receipts: receipts.map(r => ({ id: r.id, createdAt: r.createdAt.toISOString(), reversedAt: r.reversedAt?.toISOString() ?? null,
      rows: children.filter(child => r.movementIds.includes(child.id)).map(child => ({
        from: buckets.find(b => b.id === child.bucketFromId)?.name ?? "Sobre archivado",
        to: buckets.find(b => b.id === child.bucketToId)?.name ?? "Sobre archivado",
        amountFrom: child.amountFrom!.toString(), amountTo: child.amountTo!.toString(),
        currencyFrom: child.currencyFrom!, currencyTo: child.currencyTo!,
      })),
    })),
  };
}

export async function previewExchangeAllocation(db: Db, userId: string, input: { exchangeId: string; selections: FxSelection[] }) {
  const data = await context(db, userId, input.exchangeId);
  let plan;
  try { plan = planFxAllocation({ ...data.exchange, selections: input.selections, buckets: data.buckets }); }
  catch (error) { return fail(error instanceof Error ? error.message : "Selección inválida."); }
  const after = data.toAssign.map(r => ({ ...r, amount: money(r.amount)
    .plus(r.currency === data.exchange.currencyFrom ? plan.selectedFrom : money(plan.selectedTo).neg()).toString() }));
  const deficit = money(data.toAssign.find(r => r.currency === data.exchange.currencyFrom)?.amount ?? "0").neg();
  const remaining = money(data.exchange.amountFrom).minus(data.exchange.usedFrom);
  return { ...data, plan, after, proposedAssignedFrom: money(0).plus(deficit.gt(0) ? deficit : 0).clamp(0, remaining).toString() };
}

export async function allocateExchange(db: Db, userId: string, input: { exchangeId: string; requestId: string; selections: FxSelection[] }): Promise<{ id: string; reversed: boolean }> {
  if ("$transaction" in db) return db.$transaction(tx => allocateExchange(tx, userId, input), { maxWait: 15000, timeout: 30000 });
  await db.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  const signature = JSON.stringify({ exchangeId: input.exchangeId, selections: input.selections });
  const existing = await db.fxAllocation.findUnique({ where: { userId_requestId: { userId, requestId: input.requestId } } });
  if (existing) {
    if (existing.signature !== signature) throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento pertenece a otra selección." });
    return { id: existing.id, reversed: existing.reversedAt != null };
  }
  if (!input.selections.length) fail("Elegí al menos un slice para convertir.");
  const preview = await previewExchangeAllocation(db, userId, input);
  const movementIds: string[] = [];
  for (const row of preview.plan.rows) {
    const child = await db.movement.create({ data: {
      userId, parentMovementId: input.exchangeId, type: "bucket_exchange", source: "fx_allocation",
      occurredAt: new Date(),
      bucketFromId: row.bucketFromId, bucketToId: row.bucketToId,
      amountFrom: row.amountFrom, amountTo: row.amountTo,
      currencyFrom: preview.exchange.currencyFrom, currencyTo: preview.exchange.currencyTo,
      reserveCurrency: row.reserve ? preview.exchange.currencyFrom : null,
      reserveDelta: row.reserve ? money(row.amountFrom).neg().toString() : null,
      fxRate: (preview.exchange.currencyFrom === "USD" ? money(preview.exchange.amountTo).div(preview.exchange.amountFrom) : money(preview.exchange.amountFrom).div(preview.exchange.amountTo)).toDecimalPlaces(8).toString(),
      description: "Conversión de asignaciones del cambio registrado",
    } });
    movementIds.push(child.id);
  }
  const receipt = await db.fxAllocation.create({ data: { userId, exchangeId: input.exchangeId, requestId: input.requestId, signature, movementIds } });
  return { id: receipt.id, reversed: false };
}

export async function reverseExchangeAllocation(db: Db, userId: string, receiptId: string, ownerPaymentId?: string): Promise<{ id: string; reversed: boolean }> {
  if ("$transaction" in db) return db.$transaction(tx => reverseExchangeAllocation(tx, userId, receiptId, ownerPaymentId), { maxWait: 15000, timeout: 30000 });
  await db.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  const receipt = await db.fxAllocation.findFirst({ where: { id: receiptId, userId } });
  if (!receipt) throw new TRPCError({ code: "NOT_FOUND", message: "Conversión no encontrada." });
  if (receipt.reversedAt) return { id: receipt.id, reversed: true };
  const paymentLink = await db.movement.findFirst({ where: { userId, source: CARD_PAYMENT_FX_LINK, notes: receiptId } });
  if (paymentLink && paymentLink.parentMovementId !== ownerPaymentId) fail("Esta conversión pertenece a un pago. Revertí el pago completo.");
  const rows = await db.movement.findMany({ where: { userId, id: { in: receipt.movementIds } } });
  if (rows.length !== receipt.movementIds.length) fail("El historial de esta conversión está incompleto; no se puede revertir automáticamente.");
  const required = new Map<string, ReturnType<typeof money>>();
  for (const row of rows) {
    const key = `${row.bucketToId}:${row.currencyTo}`;
    required.set(key, (required.get(key) ?? money(0)).plus(row.amountTo!.toString()));
  }
  for (const [key, amount] of required) {
    const [bucketId, currency] = key.split(":");
    const slices = await bucketSlicesFor(db, bucketId, userId);
    const available = slices.currency === currency ? slices.firm : slices.reserves[currency] ?? money(0);
    if (available.lt(amount)) fail("El saldo convertido ya fue utilizado. Reponelo antes de revertir la conversión.");
  }
  const reversalIds: string[] = [];
  for (const row of rows) {
    const from = await db.bucket.findFirstOrThrow({ where: { id: row.bucketToId!, userId } });
    const reserve = from.currency !== row.currencyTo;
    const reversal = await db.movement.create({ data: {
      userId, parentMovementId: receipt.exchangeId, type: "bucket_exchange", source: "fx_allocation_reversal",
      occurredAt: new Date(),
      bucketFromId: row.bucketToId, bucketToId: row.bucketFromId,
      amountFrom: row.amountTo, amountTo: row.amountFrom, currencyFrom: row.currencyTo, currencyTo: row.currencyFrom,
      reserveCurrency: reserve ? row.currencyTo : null, reserveDelta: reserve ? money(row.amountTo!.toString()).neg().toString() : null,
      fxRate: row.fxRate, description: "Reversión de conversión presupuestaria",
    } });
    reversalIds.push(reversal.id);
  }
  await db.fxAllocation.update({ where: { id: receipt.id }, data: { reversedAt: new Date(), reversalIds } });
  return { id: receipt.id, reversed: true };
}
