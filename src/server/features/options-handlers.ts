import type { PrismaClient } from "@prisma/client";
export function optionsHandlers(db: PrismaClient, userId: string) {
  return {
    featureOptions: async () => ({
      contacts: await db.contact.findMany({
        where: { userId, archivedAt: null },
        select: { id: true, name: true },
      }),
      accounts: await db.account.findMany({
        where: { userId, archivedAt: null },
        select: { id: true, name: true, type: true, currency: true },
      }),
      buckets: await db.bucket.findMany({
        where: { userId, archivedAt: null, paymentForAccounts: { none: {} } },
        select: { id: true, name: true, currency: true },
      }),
    }),
  };
}
