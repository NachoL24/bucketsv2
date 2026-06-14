import type { PrismaClient } from "@prisma/client";

import { sum } from "@/lib/money";
import { accountBalance, bucketAvailable, toAssign, LEG_SELECT } from "./balances";

// Vista consolidada para el dashboard y las pantallas de gestión. DTOs con montos
// como STRING (no Prisma.Decimal): el tipo del cliente coincide con el runtime.
// Calcula todo con UNA query de movimientos + una de períodos + reducers en memoria.
export async function getOverview(db: PrismaClient, userId: string) {
  const [accounts, buckets, movements, periods] = await Promise.all([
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
      select: { bucketId: true, allocated: true },
    }),
  ]);

  const allocByBucket = new Map<string, string[]>();
  for (const p of periods) {
    const arr = allocByBucket.get(p.bucketId) ?? [];
    arr.push(p.allocated.toString());
    allocByBucket.set(p.bucketId, arr);
  }

  const paymentBucketIds = new Set(
    accounts
      .map((a) => a.paymentBucketId)
      .filter((id): id is string => id !== null),
  );

  const bucketDtos = buckets.map((b) => {
    const allocatedTotal = sum(allocByBucket.get(b.id) ?? []).toString();
    return {
      id: b.id,
      name: b.name,
      currency: b.currency,
      monthlyTarget: b.monthlyTarget?.toString() ?? null,
      goalTarget: b.goalTarget?.toString() ?? null,
      available: bucketAvailable(movements, b.id, allocatedTotal).toString(),
      isPaymentBucket: paymentBucketIds.has(b.id),
    };
  });

  const accountDtos = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    currency: a.currency,
    paymentBucketId: a.paymentBucketId,
    balance: accountBalance(movements, a.id).toString(),
  }));

  const currencies = ["ARS", "USD"] as const;
  const toAssignDtos = currencies
    .filter(
      (cur) =>
        accountDtos.some((a) => a.currency === cur) ||
        bucketDtos.some((b) => b.currency === cur),
    )
    .map((cur) => {
      const realBalances = accountDtos
        .filter((a) => a.type !== "credit_card" && a.currency === cur)
        .map((a) => a.balance);
      const bucketAvails = bucketDtos
        .filter((b) => b.currency === cur)
        .map((b) => b.available);
      return {
        currency: cur,
        amount: toAssign(realBalances, bucketAvails).toString(),
      };
    });

  return { accounts: accountDtos, buckets: bucketDtos, toAssign: toAssignDtos };
}
