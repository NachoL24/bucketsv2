import Decimal from "decimal.js";
import type { PrismaClient, Prisma } from "@prisma/client";
import { applyBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";

type DbClient = PrismaClient | Prisma.TransactionClient;

import {
  accountBalance,
  bucketSliceEffects,
  bucketAvailableFromSlices,
  combineSlices,
  LEG_SELECT,
  toLeg,
  type PeriodRow,
  type BucketSlices,
} from "./balances";

/** Balance de una cuenta consultando la DB. */
export async function accountBalanceFor(
  db: DbClient,
  accountId: string,
  userId?: string,
): Promise<Decimal> {
  const movements = await db.movement.findMany({
    where: {
      OR: [{ accountFromId: accountId }, { accountToId: accountId }],
      ...(userId ? { userId } : {}),
    },
    select: LEG_SELECT,
  });
  return accountBalance(movements.map(toLeg), accountId);
}

/** Slices actuales de un bucket desde la DB (filas de fondeo + efectos marcados), en moneda de origen. */
export async function bucketSlicesFor(
  db: DbClient,
  bucketId: string,
  userId?: string,
): Promise<{ currency: string; firm: Decimal; reserves: Record<string, Decimal> }> {
  const [bucket, periods, movements] = await Promise.all([
    userId
      ? db.bucket.findFirstOrThrow({ where: { id: bucketId, userId }, select: { currency: true, userId: true, paymentForAccounts: { select: { id: true }, take: 1 } } })
      : db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true, userId: true, paymentForAccounts: { select: { id: true }, take: 1 } } }),
    db.bucketPeriod.findMany({
      where: { bucketId, ...(userId ? { bucket: { is: { userId } } } : {}) },
      select: { allocated: true, sourceCurrency: true },
    }),
    db.movement.findMany({
      where: {
        OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }],
        ...(userId ? { userId } : {}),
      },
      select: LEG_SELECT,
    }),
  ]);
  const offsets = bucket.paymentForAccounts.length
    ? [] : (await readBudgetMonthCloseOffsets(db, bucket.userId)).get(bucketId) ?? [];
  const effects = applyBudgetMonthCloseOffsets(bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency), bucket.currency, offsets);
  const { firm, reserves } = combineSlices(bucket.currency, periods, effects);
  return { currency: bucket.currency, firm, reserves };
}

/** Disponible real de un bucket consultando la DB: considera moneda de origen y
 * cotización indicativa para reservas cross-moneda. Usado por fund/detail y tests. */
export async function bucketAvailableFor(
  db: DbClient,
  bucketId: string,
  fxRateUsdArs: string | null = null,
): Promise<Decimal> {
  const [bucket, periods, movements] = await Promise.all([
    db.bucket.findUniqueOrThrow({ where: { id: bucketId }, select: { currency: true, userId: true, paymentForAccounts: { select: { id: true }, take: 1 } } }),
    db.bucketPeriod.findMany({
      where: { bucketId },
      select: { allocated: true, sourceCurrency: true, indicativeRate: true },
    }),
    db.movement.findMany({
      where: { OR: [{ bucketId }, { bucketFromId: bucketId }, { bucketToId: bucketId }] },
      select: LEG_SELECT,
    }),
  ]);
  const rows: PeriodRow[] = periods.map((p) => ({
    sourceCurrency: p.sourceCurrency,
    allocated: p.allocated.toString(),
    indicativeRate: p.indicativeRate?.toString() ?? null,
  }));
  const offsets = bucket.paymentForAccounts.length
    ? [] : (await readBudgetMonthCloseOffsets(db, bucket.userId)).get(bucketId) ?? [];
  return bucketAvailableFromSlices(
    bucket.currency,
    rows,
    applyBudgetMonthCloseOffsets(bucketSliceEffects(movements.map(toLeg), bucketId, bucket.currency), bucket.currency, offsets),
    fxRateUsdArs,
  );
}

// Re-export BucketSlices so callers that only need the type don't have to import balances directly.
export type { BucketSlices };
