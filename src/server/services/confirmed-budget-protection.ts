import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { budgetMonthCloseFormat } from "./budget-month-close-confirmation";
import type { getOverview } from "./overview";

const receiptProtection = budgetCloseProtectionInput.extend({
  protectedBuckets: z.array(z.object({
    bucketId: z.string().uuid(),
    backingAccountId: z.string().uuid().nullish().transform((id) => id ?? undefined),
  }).strict()).max(100),
}).strip();

type Close = { month: string; formatVersion: number; snapshot: unknown };
type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets">;

export function confirmedBudgetProtection(overview: Snapshot, close: Close) {
  const protection = receiptProtection.safeParse(close.snapshot);
  if (close.formatVersion !== budgetMonthCloseFormat || !protection.success) return null;
  const { protectedAccountIds, protectedBuckets } = protection.data;
  const accounts = new Set(overview.accounts.filter((row) => row.type !== "credit_card").map(({ id }) => id));
  const buckets = new Set(overview.buckets.filter((row) => !row.isPaymentBucket).map(({ id }) => id));
  const protectedAccounts = new Set(protectedAccountIds);
  if (protectedAccounts.size !== protectedAccountIds.length ||
      new Set(protectedBuckets.map(({ bucketId }) => bucketId)).size !== protectedBuckets.length ||
      protectedAccountIds.some((id) => !accounts.has(id)) ||
      protectedBuckets.some(({ bucketId, backingAccountId }) => !buckets.has(bucketId) ||
        (backingAccountId !== undefined && !protectedAccounts.has(backingAccountId)))) return null;
  return protection.data;
}

export function readLatestBudgetClose(tx: Prisma.TransactionClient, userId: string, asOf: Date) {
  return tx.budgetMonthClose.findFirst({
    where: { userId, cutoff: { lte: asOf }, confirmedAt: { lte: asOf } },
    orderBy: [{ cutoff: "desc" }, { confirmedAt: "desc" }, { month: "desc" }],
    select: { month: true, formatVersion: true, snapshot: true },
  });
}
