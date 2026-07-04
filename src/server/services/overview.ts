import type { PrismaClient } from "@prisma/client";

import { sum } from "@/lib/money";
import {
  accountBalance,
  bucketBalance,
  bucketAvailableFromPeriods,
  toAssignByCurrency,
  toLeg,
  LEG_SELECT,
  type PeriodRow,
} from "./balances";

// Vista consolidada para el dashboard y las pantallas de gestión. DTOs con montos
// como STRING (no Prisma.Decimal): el tipo del cliente coincide con el runtime.
// Calcula todo con UNA query de movimientos + una de períodos + reducers en memoria.
export async function getOverview(db: PrismaClient, userId: string) {
  const [accounts, buckets, movementsRaw, periodsRaw] = await Promise.all([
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
  ]);
  const movements = movementsRaw.map(toLeg);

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

  const bucketDtos = buckets.map((b) => ({
    id: b.id,
    name: b.name,
    currency: b.currency,
    monthlyTarget: b.monthlyTarget?.toString() ?? null,
    goalTarget: b.goalTarget?.toString() ?? null,
    available: bucketAvailableFromPeriods(
      b.currency,
      rowsByBucket.get(b.id) ?? [],
      bucketBalance(movements, b.id),
    ).toString(),
    isPaymentBucket: paymentBucketIds.has(b.id),
  }));

  const accountDtos = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    currency: a.currency,
    paymentBucketId: a.paymentBucketId,
    balance: accountBalance(movements, a.id).toString(),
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

  // Efecto neto de los movimientos sobre los sobres de cada moneda (gasto, etc.).
  // Necesario para que "Para asignar" no se mueva al gastar de un sobre.
  const bucketEffects = (["ARS", "USD"] as const).map((cur) => ({
    currency: cur,
    effect: sum(
      buckets.filter((b) => b.currency === cur).map((b) => bucketBalance(movements, b.id).toString()),
    ).toString(),
  }));

  const toAssignDtos = toAssignByCurrency(realByCurrency, sourcedAllocations, bucketEffects);

  return { accounts: accountDtos, buckets: bucketDtos, toAssign: toAssignDtos };
}
