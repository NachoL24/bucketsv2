import type { PrismaClient } from "@prisma/client";

import { accountBalance, bucketBalance, LEG_SELECT } from "./balances";

// Vista consolidada para el dashboard y las pantallas de gestión. Devuelve DTOs
// con los montos como STRING (no Prisma.Decimal): así el tipo del cliente coincide
// con el runtime (sin transformer, Decimal se serializa a string igual). Calcula
// todos los balances con UNA sola query de movimientos + reducers en memoria.
export async function getOverview(db: PrismaClient, userId: string) {
  const [accounts, buckets, movements] = await Promise.all([
    db.account.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.bucket.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    db.movement.findMany({ where: { userId }, select: LEG_SELECT }),
  ]);

  const paymentBucketIds = new Set(
    accounts
      .map((a) => a.paymentBucketId)
      .filter((id): id is string => id !== null),
  );

  return {
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      groupKey: a.groupKey,
      paymentBucketId: a.paymentBucketId,
      balance: accountBalance(movements, a.id).toString(),
    })),
    buckets: buckets.map((b) => ({
      id: b.id,
      name: b.name,
      type: b.type,
      currency: b.currency,
      monthlyBudget: b.monthlyBudget?.toString() ?? null,
      goalTarget: b.goalTarget?.toString() ?? null,
      balance: bucketBalance(movements, b.id).toString(),
      // El bucket reserve de pago se muestra agrupado bajo su tarjeta (CEO 2026-06-07).
      isPaymentBucket: paymentBucketIds.has(b.id),
    })),
  };
}
