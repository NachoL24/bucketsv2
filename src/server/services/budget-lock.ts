import type { Prisma, PrismaClient } from "@prisma/client";
export async function withBudgetLock<T>(db: PrismaClient, userId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    return work(tx);
  }, { maxWait: 15000, timeout: 30000 });
}
