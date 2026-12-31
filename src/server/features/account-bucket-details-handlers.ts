import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { getDashboardBucketDetail } from "@/server/services/dashboard-overview";
import { accountDetailForUser } from "@/server/services/details";

const detailInput = z.object({ id: z.string().uuid() });

export function accountBucketDetailsHandlers(db: PrismaClient, userId: string) {
  return {
    accountDetail: (input: unknown) => {
      const { id } = detailInput.parse(input);
      return accountDetailForUser(db, userId, id);
    },
    bucketDetail: (input: unknown) => {
      const { id } = detailInput.parse(input);
      return getDashboardBucketDetail(db, userId, id);
    },
  };
}
