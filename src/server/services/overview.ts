import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";

import { sum } from "@/lib/money";
import {
  accountBalance,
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
export async function getOverview(db: PrismaClient, userId: string) {
  const [accounts, buckets, movementsRaw, periodsRaw, user] = await Promise.all([
    db.account.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.bucket.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.movement.findMany({ where: { userId }, select: LEG_SELECT }),
    db.bucketPeriod.findMany({
      where: { bucket: { userId } },
      select: { bucketId: true, allocated: true, sourceCurrency: true, indicativeRate: true },
    }),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { fxRateUsdArs: true } }),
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
  for (const b of buckets) {
    sliceEffectsByBucket.set(b.id, bucketSliceEffects(legs, b.id, b.currency));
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
    isPaymentBucket: paymentBucketIds.has(b.id),
  }));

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

  const sourcedAllocations = periodsRaw.map((p) => ({
    sourceCurrency: p.sourceCurrency,
    allocated: p.allocated.toString(),
  }));

  // Solo los efectos ya liquidados en cuentas reales impactan Para asignar.
  // credit_expense queda afuera: es deuda/faltante, no consumo de efectivo.
  const settledEffByCcy = bucketEffectsByCurrency(
    legs.filter((leg) => leg.type !== "credit_expense"),
    buckets.map((b) => ({ id: b.id, currency: b.currency })),
  );
  const bucketEffects = (["ARS", "USD"] as const).map((cur) => ({
    currency: cur,
    effect: (settledEffByCcy[cur] ?? new Decimal(0)).toString(),
  }));

  const toAssignDtos = toAssignByCurrency(realByCurrency, sourcedAllocations, bucketEffects);
  const reconciliation = reconcileByCurrency(
    realByCurrency,
    sourcedAllocations,
    bucketEffects,
    toAssignDtos,
  );

  const netWorth = calculateNetWorth(accountDtos, fxRef);

  return {
    accounts: accountDtos,
    buckets: bucketDtos,
    toAssign: toAssignDtos,
    reconciliation,
    fxRateUsdArs: fxRef,
    netWorth,
  };
}
