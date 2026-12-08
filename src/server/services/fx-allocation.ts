import { createHash } from "node:crypto";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { CARD_PAYMENT_FX_LINK } from "@/lib/card-payment";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { money } from "@/lib/money";
import { fxBudgetMonthSchema, planFxAllocation, type FxSelection } from "@/lib/fx-allocation";
import { bucketSlicesFor } from "./bucket-queries";
import { applyBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { getOverview } from "./overview";
import { bucketSliceEffects, combineSlices, LEG_SELECT, toLeg } from "./balances";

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
  const [rawBuckets, cards, receipts, children, overview, user] = await Promise.all([
    db.bucket.findMany({ where: { userId, archivedAt: null } }),
    db.account.findMany({ where: { userId, paymentBucketId: { not: null } }, select: { paymentBucketId: true } }),
    db.fxAllocation.findMany({ where: { userId, exchangeId }, orderBy: { createdAt: "asc" } }),
    db.movement.findMany({ where: { userId, parentMovementId: exchangeId, type: "bucket_exchange" } }),
    getOverview(db, userId),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
  ]);
  const { usedFrom, usedTo } = exchangeAllocationUsage(exchange, receipts, children);
  const buckets = await Promise.all(rawBuckets.map(async b => {
    const slices = await bucketSlicesFor(db, b.id, userId);
    return { id: b.id, name: b.name, currency: b.currency, firm: slices.firm.toString(),
      reserves: Object.fromEntries(Object.entries(slices.reserves).map(([ccy, value]) => [ccy, value.toString()])),
      isPaymentBucket: cards.some(c => c.paymentBucketId === b.id) };
  }));
  return {
    timezone: user.timezone,
    exchangeDate: exchange.occurredAt,
    exchange: { id: exchange.id, currencyFrom: exchange.currencyFrom, currencyTo: exchange.currencyTo,
      amountFrom: exchange.amountFrom!.toString(), amountTo: exchange.amountTo!.toString(),
      usedFrom: usedFrom.toString(), usedTo: usedTo.toString() },
    buckets, toAssign: overview.toAssign,
    receipts: receipts.map(receipt => {
      const legs = children.filter(child => receipt.movementIds.includes(child.id));
      return {
        id: receipt.id, createdAt: receipt.createdAt.toISOString(), reversedAt: receipt.reversedAt?.toISOString() ?? null,
        budgetMonth: legs[0] ? formatInTimeZone(legs[0].occurredAt, user.timezone, "yyyy-MM") : null,
        rows: legs.map(child => ({
          from: buckets.find(b => b.id === child.bucketFromId)?.name ?? "Sobre archivado",
          to: buckets.find(b => b.id === child.bucketToId)?.name ?? "Sobre archivado",
          amountFrom: child.amountFrom!.toString(), amountTo: child.amountTo!.toString(),
          currencyFrom: child.currencyFrom!, currencyTo: child.currencyTo!,
        })),
      };
    }),
  };
}

type AllocationInput = { exchangeId: string; selections: FxSelection[]; budgetMonth?: string };
type Plan = ReturnType<typeof planFxAllocation>;
type Bucket = Awaited<ReturnType<typeof context>>["buckets"][number];

function nextMonth(month: string) {
  const [year, value] = month.split("-").map(Number);
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
}

async function monthImpact(db: Db, userId: string, buckets: Bucket[], plan: Plan, month: string, currentMonth: string, timezone: string, currencyFrom: string, currencyTo: string) {
  const ids = [...new Set(plan.rows.flatMap(r => [r.bucketFromId, r.bucketToId]))];
  if (!ids.length) return [];
  // Evaluate every affected closing balance that can change, plus the current month.
  // A reservation made after the chosen month cannot finance its historical close.
  const [periods, movements, offsets] = await Promise.all([
    db.bucketPeriod.findMany({ where: { bucketId: { in: ids }, bucket: { userId } } }),
    db.movement.findMany({
      where: { userId, OR: [{ bucketId: { in: ids } }, { bucketFromId: { in: ids } }, { bucketToId: { in: ids } }],
        occurredAt: { lt: fromZonedTime(`${nextMonth(currentMonth)}-01T00:00:00`, timezone) } },
      select: { ...LEG_SELECT, occurredAt: true },
    }),
    readBudgetMonthCloseOffsets(db, userId, fromZonedTime(`${nextMonth(currentMonth)}-01T00:00:00`, timezone)),
  ]);
  const datedPeriods = periods.map(p => ({ ...p, month: p.periodStart.toISOString().slice(0, 7) }));
  const datedMovements = movements.map(m => ({ month: formatInTimeZone(m.occurredAt, timezone, "yyyy-MM"), leg: toLeg(m) }));
  const months = new Set([month, currentMonth]);
  for (const { month: eventMonth } of [...datedPeriods, ...datedMovements]) {
    if (eventMonth >= month && eventMonth <= currentMonth) months.add(eventMonth);
  }
  for (const id of ids) {
    for (const offset of offsets.get(id) ?? []) {
      const eventMonth = formatInTimeZone(offset.cutoff, timezone, "yyyy-MM");
      if (eventMonth >= month && eventMonth <= currentMonth) months.add(eventMonth);
    }
  }
  return [...months].sort().map(period => {
    const end = fromZonedTime(`${nextMonth(period)}-01T00:00:00`, timezone);
    const legs = datedMovements.filter(m => m.month <= period).map(m => m.leg);
    return {
      month: period,
      buckets: buckets.filter(b => ids.includes(b.id)).sort((a, b) => a.id.localeCompare(b.id)).map(bucket => {
        const slices = applyBudgetMonthCloseOffsets(
          combineSlices(bucket.currency, datedPeriods.filter(p => p.bucketId === bucket.id && p.month <= period),
            bucketSliceEffects(legs, bucket.id, bucket.currency)),
          bucket.currency, (offsets.get(bucket.id) ?? []).filter(offset => offset.cutoff < end),
        );
        const source = plan.rows.find(r => r.bucketFromId === bucket.id);
        const destinations = plan.rows.filter(r => r.bucketToId === bucket.id);
        const currencies = [...new Set([...(source ? [currencyFrom] : []), ...(destinations.length ? [currencyTo] : [])])];
        return {
          id: bucket.id, name: bucket.name,
          slices: currencies.map(currency => {
            const before = bucket.currency === currency ? slices.firm : slices.reserves[currency] ?? money(0);
            const debit = currency === currencyFrom && source ? money(source.amountFrom) : money(0);
            const credit = currency === currencyTo ? destinations.reduce((total, row) => total.plus(row.amountTo), money(0)) : money(0);
            if (month < currentMonth && debit.gt(0) && before.lt(debit)) {
              fail(`Saldo insuficiente de ${currency} en ${bucket.name} al cierre de ${period}.`);
            }
            return { currency, before: before.toString(), after: before.minus(debit).plus(credit).toString() };
          }),
        };
      }),
    };
  });
}

export async function previewExchangeAllocation(db: Db, userId: string, input: AllocationInput) {
  const { timezone, exchangeDate, ...data } = await context(db, userId, input.exchangeId);
  const now = new Date();
  const currentMonth = formatInTimeZone(now, timezone, "yyyy-MM");
  const exchangeMonth = formatInTimeZone(exchangeDate, timezone, "yyyy-MM");
  const budgetMonth = input.budgetMonth ?? currentMonth;
  if (input.budgetMonth !== undefined && (!fxBudgetMonthSchema.safeParse(budgetMonth).success || budgetMonth < exchangeMonth || budgetMonth > currentMonth)) {
    fail("Elegí un mes entre el cambio registrado y el mes actual.");
  }
  if (budgetMonth < currentMonth && await db.budgetMonthClose.findFirst({
    where: { userId, month: { gte: budgetMonth } }, select: { month: true },
  })) fail("Ese mes ya quedó incluido en un cierre. Aplicá el cambio en el mes actual.");
  let plan;
  try { plan = planFxAllocation({ ...data.exchange, selections: input.selections, buckets: data.buckets }); }
  catch (error) { return fail(error instanceof Error ? error.message : "Selección inválida."); }
  if (budgetMonth < currentMonth && plan.rows.some(row => data.buckets.some(b => b.isPaymentBucket && b.id === row.bucketFromId))) {
    fail("Las reservas de tarjeta solo se pueden convertir en el mes actual.");
  }
  const impact = input.budgetMonth === undefined ? [] : await monthImpact(db, userId, data.buckets, plan, budgetMonth, currentMonth, timezone, data.exchange.currencyFrom, data.exchange.currencyTo);
  const after = data.toAssign.map(r => ({ ...r, amount: money(r.amount)
    .plus(r.currency === data.exchange.currencyFrom ? plan.selectedFrom : money(plan.selectedTo).neg()).toString() }));
  const deficit = money(data.toAssign.find(r => r.currency === data.exchange.currencyFrom)?.amount ?? "0").neg();
  const remaining = money(data.exchange.amountFrom).minus(data.exchange.usedFrom);
  return { ...data, budgetMonth, currentMonth, exchangeMonth, monthImpact: impact, plan, after, proposedAssignedFrom: money(0).plus(deficit.gt(0) ? deficit : 0).clamp(0, remaining).toString() };
}

export function exchangeAllocationPreviewToken(userId: string, preview: Awaited<ReturnType<typeof previewExchangeAllocation>>) {
  return createHash("sha256").update(JSON.stringify({
    userId, exchange: preview.exchange, plan: preview.plan, budgetMonth: preview.budgetMonth, monthImpact: preview.monthImpact,
    toAssign: preview.toAssign, after: preview.after,
    buckets: preview.buckets.filter(bucket => preview.plan.rows.some(
      row => row.bucketFromId === bucket.id || row.bucketToId === bucket.id,
    )).map(({ id, firm, reserves }) => ({ id, firm, reserves: Object.entries(reserves).sort() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  })).digest("hex");
}

export async function allocateExchange(db: Db, userId: string, input: AllocationInput & { requestId: string; previewToken?: string }): Promise<{ id: string; reversed: boolean }> {
  if ("$transaction" in db) return db.$transaction(tx => allocateExchange(tx, userId, input), { maxWait: 15000, timeout: 30000 });
  await db.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  const signature = JSON.stringify({ exchangeId: input.exchangeId, selections: input.selections, budgetMonth: input.budgetMonth });
  const existing = await db.fxAllocation.findUnique({ where: { userId_requestId: { userId, requestId: input.requestId } } });
  if (existing) {
    if (existing.signature !== signature) throw new TRPCError({ code: "CONFLICT", message: "La clave de reintento pertenece a otra selección o mes." });
    return { id: existing.id, reversed: existing.reversedAt != null };
  }
  if (!input.selections.length) fail("Elegí al menos un slice para convertir.");
  const preview = await previewExchangeAllocation(db, userId, input);
  if ((input.budgetMonth !== undefined || input.previewToken !== undefined) && exchangeAllocationPreviewToken(userId, preview) !== input.previewToken) {
    throw new TRPCError({ code: "CONFLICT", message: "El presupuesto cambió. Volvé a revisar la vista previa antes de confirmar." });
  }
  const occurredAt = new Date();
  if (input.budgetMonth !== undefined) {
    const { timezone } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    if (formatInTimeZone(occurredAt, timezone, "yyyy-MM") !== preview.currentMonth) {
      throw new TRPCError({ code: "CONFLICT", message: "Cambió el mes actual. Volvé a revisar la vista previa." });
    }
    if (input.budgetMonth < preview.currentMonth) {
      occurredAt.setTime(fromZonedTime(`${nextMonth(input.budgetMonth)}-01T00:00:00`, timezone).getTime() - 1);
    }
  }
  const movementIds: string[] = [];
  for (const row of preview.plan.rows) {
    const child = await db.movement.create({ data: {
      userId, parentMovementId: input.exchangeId, type: "bucket_exchange", source: "fx_allocation",
      occurredAt,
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
