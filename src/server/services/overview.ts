import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@prisma/client";

import { sum } from "@/lib/money";
import { applyBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { getContactWealthPositions } from "./contact-wealth";
import {
  accountBalance,
  isCreditBudgetEffect,
  bucketSliceEffects,
  bucketAvailableFromSlices,
  combineSlices,
  bucketEffectsByCurrency,
  calculateNetWorth,
  reconcileByCurrency,
  toAssignByCurrency,
  toLeg,
  LEG_SELECT,
  type BucketSlices,
  type PeriodRow,
} from "./balances";


// Vista consolidada para el dashboard y las pantallas de gestión. DTOs con montos
// como STRING (no Prisma.Decimal): el tipo del cliente coincide con el runtime.
// Calcula todo con UNA query de movimientos + una de períodos + reducers en memoria.
export async function getOverview(db: PrismaClient | Prisma.TransactionClient, userId: string,
  options?: { asOf?: Date; includeSettledEnvelopePositions?: boolean; ledgerThrough?: { instant: Date; periodStart: Date }; proposedNativeCashOffsets?: readonly { bucketId: string; currency: string; amount: string }[]; proposedOffsets?: readonly { bucketId: string; currency: string; amount: string }[] },
) {
  const through = options?.ledgerThrough;
  const movementFilter = { userId, ...(through ? { occurredAt: { lte: through.instant } } : {}) };
  const [accounts, buckets, movementsRaw, periodsRaw, user, recoveryGroups, recentMovements, contactPositions, closeOffsets, nativeCashOffsets, installmentReserves] = await Promise.all([
    db.account.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.bucket.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.movement.findMany({ where: movementFilter, select: LEG_SELECT }),
    db.bucketPeriod.findMany({
      where: { bucket: { userId }, ...(through ? { periodStart: { lte: through.periodStart } } : {}) },
      select: { bucketId: true, allocated: true, sourceCurrency: true, indicativeRate: true },
    }),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } }),
    db.recovery.groupBy({
      by: ["currency"], where: { userId, status: "open", ...(through ? { movement: movementFilter } : {}) },
      _sum: { amount: true }, _count: { _all: true },
    }),
    db.movement.findMany({
      where: movementFilter, take: 6, orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      select: { id: true, type: true, description: true, occurredAt: true, currencyFrom: true, currencyTo: true, amountFrom: true, amountTo: true },
    }),
    getContactWealthPositions(db, userId, through?.instant),
    readBudgetMonthCloseOffsets(db, userId, options?.asOf),
    readBudgetMonthCloseOffsets(db, userId, options?.asOf, "nativeCashOffsets"),
    db.installment.groupBy({
      by: ["seriesId"],
      where: { userId, status: "planned", movementId: null, reservedAmount: { gt: 0 },
        ...(through ? { series: { createdAt: { lte: through.instant } } } : {}) },
      _sum: { reservedAmount: true },
    }).then(async rows => {
      if (!rows.length) return [];
      const series = await db.installmentSeries.findMany({
        where: { userId, id: { in: rows.map(row => row.seriesId) } }, select: { id: true, reservationCurrency: true },
      });
      const byId = new Map(series.map(row => [row.id, row.reservationCurrency]));
      return rows.flatMap(row => {
        const sourceCurrency = byId.get(row.seriesId);
        return sourceCurrency ? [{ sourceCurrency, allocated: row._sum.reservedAmount!.toString() }] : [];
      });
    }),
  ]);
  const legs = movementsRaw.map(toLeg);
  const fxRef = user.fxRateUsdArs?.toString() ?? null;

  // Agrupar filas de períodos por bucket para los reducers cross-moneda
  const rowsByBucket = new Map<string, PeriodRow[]>();
  for (const p of periodsRaw) {
    const arr = rowsByBucket.get(p.bucketId) ?? [];
    arr.push({
      sourceCurrency: p.sourceCurrency,
      allocated: p.allocated.toString(),
      indicativeRate: p.indicativeRate?.toString() ?? null,
    });
    rowsByBucket.set(p.bucketId, arr);
  }

  const paymentBucketIds = new Set(
    accounts
      .map((a) => a.paymentBucketId)
      .filter((id): id is string => id !== null),
  );

  // Pre-computar slice effects por bucket: evita el doble scan O(2×N×M) que ocurría
  // al llamar bucketSliceEffects tanto en available como dentro de bucketEffectsByCurrency.
  const sliceEffectsByBucket = new Map<string, BucketSlices>();
  const proposedByBucket = new Map<string, { currency: string; amount: string }[]>();
  for (const offset of options?.proposedOffsets ?? []) {
    const list = proposedByBucket.get(offset.bucketId) ?? [];
    list.push(offset);
    proposedByBucket.set(offset.bucketId, list);
  }
  for (const b of buckets) {
    sliceEffectsByBucket.set(b.id, applyBudgetMonthCloseOffsets(
      bucketSliceEffects(legs, b.id, b.currency), b.currency,
      paymentBucketIds.has(b.id) ? [] : [...closeOffsets.get(b.id) ?? [], ...proposedByBucket.get(b.id) ?? []],
    ));
  }

  const bucketDtos = buckets.map((b) => ({
    id: b.id,
    name: b.name,
    currency: b.currency,
    monthlyTarget: b.monthlyTarget?.toString() ?? null,
    goalTarget: b.goalTarget?.toString() ?? null,
    available: bucketAvailableFromSlices(
      b.currency,
      rowsByBucket.get(b.id) ?? [],
      sliceEffectsByBucket.get(b.id)!,
      fxRef,
    ).toString(),
    firm: combineSlices(
      b.currency,
      rowsByBucket.get(b.id) ?? [],
      sliceEffectsByBucket.get(b.id)!,
    ).firm.toString(),
    reserves: Object.fromEntries(Object.entries(combineSlices(b.currency, rowsByBucket.get(b.id) ?? [], sliceEffectsByBucket.get(b.id)!).reserves).map(([currency, value]) => [currency, value.toString()])),
    isPaymentBucket: paymentBucketIds.has(b.id),
  }));

  const settledEnvelopePositions = options?.includeSettledEnvelopePositions ? (() => {
    const settledLegs = legs.filter(leg => !isCreditBudgetEffect(leg));
    return buckets.map(bucket => {
      const isPaymentBucket = paymentBucketIds.has(bucket.id);
      const effects = applyBudgetMonthCloseOffsets(
        bucketSliceEffects(settledLegs, bucket.id, bucket.currency),
        bucket.currency, isPaymentBucket ? [] : nativeCashOffsets.get(bucket.id) ?? [],
      );
      const { firm, reserves } = combineSlices(bucket.currency, rowsByBucket.get(bucket.id) ?? [], effects);
      return { id: bucket.id, currency: bucket.currency, isPaymentBucket, firm: firm.toString(),
        reserves: Object.fromEntries(Object.entries(reserves).map(([key, value]) => [key, value.toString()])) };
    });
  })() : undefined;

  const accountDtos = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    currency: a.currency,
    paymentBucketId: a.paymentBucketId,
    balance: accountBalance(legs, a.id).toString(),
  }));

  // "Para asignar" por moneda = saldo real − Σ allocated cuyo source = esa moneda.
  // Se usa toAssignByCurrency para manejar correctamente las reservas cross-moneda.
  const realByCurrency = (["ARS", "USD"] as const)
    .filter(
      (cur) =>
        accountDtos.some((a) => a.currency === cur) ||
        buckets.some((b) => b.currency === cur),
    )
    .map((cur) => ({
      currency: cur,
      balance: sum(
        accountDtos
          .filter((a) => a.type !== "credit_card" && a.currency === cur)
          .map((a) => a.balance),
      ).toString(),
    }));

  const sourcedAllocations = [
    ...periodsRaw.map((p) => ({ sourceCurrency: p.sourceCurrency, allocated: p.allocated.toString() })),
    ...installmentReserves,
  ];

  // Solo los efectos ya liquidados en cuentas reales impactan Para asignar.
  // Deuda y conciliaciones sin efectivo no entran en esta proyección de caja.
  const settledEffByCcy = bucketEffectsByCurrency(
    legs.filter((leg) => !isCreditBudgetEffect(leg)),
    buckets.map((b) => ({ id: b.id, currency: b.currency })),
  );
  const nativeCashRows = [...[...nativeCashOffsets.values()].flat(), ...(options?.proposedNativeCashOffsets ?? [])]
    .filter(row => !paymentBucketIds.has(row.bucketId));
  const bucketEffects = (["ARS", "USD"] as const).map((cur) => ({
    currency: cur,
    effect: (settledEffByCcy[cur] ?? new Decimal(0))
      .plus(sum(nativeCashRows.filter(row => row.currency === cur).map(row => row.amount))).toString(),
  }));

  const toAssignDtos = toAssignByCurrency(realByCurrency, sourcedAllocations, bucketEffects);
  const reconciliation = reconcileByCurrency(
    realByCurrency,
    sourcedAllocations,
    bucketEffects,
    toAssignDtos,
  );

  const netWorth = calculateNetWorth(accountDtos, fxRef, contactPositions);

  return {
    ...(settledEnvelopePositions ? { settledEnvelopePositions } : {}),
    accounts: accountDtos,
    buckets: bucketDtos,
    toAssign: toAssignDtos,
    reconciliation,
    fxRateUsdArs: fxRef,
    netWorth,
    summary: {
      totals: (["ARS", "USD"] as const).filter((currency) => accountDtos.some((a) => a.currency === currency)).map((currency) => ({
        currency,
        real: sum(accountDtos.filter((a) => a.currency === currency && a.type !== "credit_card").map((a) => a.balance)).toString(),
        debt: sum(accountDtos.filter((a) => a.currency === currency && a.type === "credit_card").map((a) => a.balance)).toString(),
        toAssign: toAssignDtos.find((row) => row.currency === currency)?.amount ?? "0",
        reconciliation: reconciliation.find((row) => row.currency === currency),
      })),
      recoveryTotals: recoveryGroups.flatMap((row) => {
        const total = row._sum.amount?.toString() ?? "0";
        return new Decimal(total).isZero() ? [] : [{ currency: row.currency, total, count: row._count._all }];
      }).sort((a, b) => a.currency.localeCompare(b.currency)),
      reconciliationIssues: reconciliation.filter((row) => !row.isReconciled),
      overspentBucketIds: bucketDtos.filter((bucket) => new Decimal(bucket.available).lt(0)).map((bucket) => bucket.id),
      recentMovements: recentMovements.map((movement) => ({
        ...movement, occurredAt: movement.occurredAt.toISOString(),
        amountFrom: movement.amountFrom?.toString() ?? null,
        amountTo: movement.amountTo?.toString() ?? null,
      })),
    },
  };
}
