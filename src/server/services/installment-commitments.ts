import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Already budgeted purchases: keep their future debt covered until posting. */
export async function convertedCommitmentFor(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
  cardId: string,
) {
  const result = await db.installment.aggregate({
    where: { userId, status: "planned", series: { cardId, userId, sourceMovementId: { not: null } } },
    _sum: { amount: true },
  });
  return new Decimal(result._sum.amount?.toString() ?? "0");
}
