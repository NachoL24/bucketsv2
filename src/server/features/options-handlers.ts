import type { PrismaClient } from "@prisma/client";
import { getOverview } from "@/server/services/overview";
export function optionsHandlers(db: PrismaClient, userId: string) {
  return {
    featureOptions: async () => {
      const [overview, contacts] = await Promise.all([
        getOverview(db, userId),
        db.contact.findMany({
          where: { userId, archivedAt: null },
          select: { id: true, name: true },
        }),
      ]);
      return {
        contacts,
        accounts: overview.accounts.map(({ id, name, type, currency }) => ({ id, name, type, currency })),
        buckets: overview.buckets,
        fxRateUsdArs: overview.fxRateUsdArs,
        toAssign: overview.toAssign,
      };
    },
  };
}
