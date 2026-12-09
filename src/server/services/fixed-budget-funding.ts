import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { money } from "@/lib/money";
import type { getOverview } from "./overview";

type Overview = Awaited<ReturnType<typeof getOverview>>;

export const fixedFundingAllocations = z.array(z.object({
  bucketId: z.string().uuid(),
  amountArs: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).pipe(z.string().refine((value) => money(value).gt(0))),
}).strict()).min(1).max(100);

/** Projection only. Native slices stay untouched for cash and payment tools. */
export async function overlayFixedBudgetFunding(
  tx: Prisma.TransactionClient, userId: string, overview: Overview, asOf: Date, proposedCutoff?: Date,
): Promise<Overview> {
  const rows = await tx.fixedBudgetFunding.findMany({
    where: { userId, createdAt: { lte: asOf } }, select: { allocations: true, createdAt: true },
  });
  if (rows.length === 0) return overview;
  const latestCutoff = { where: { userId, cutoff: { lte: asOf } }, orderBy: { cutoff: "desc" }, select: { cutoff: true } } as const;
  const [close, restart] = await Promise.all([
    tx.budgetMonthClose.findFirst(latestCutoff), tx.budgetReset.findFirst(latestCutoff),
  ]);
  const cutoff = Math.max(close?.cutoff.getTime() ?? -Infinity, restart?.cutoff.getTime() ?? -Infinity, proposedCutoff?.getTime() ?? -Infinity);
  const amounts = new Map<string, ReturnType<typeof money>>();
  for (const row of rows) {
    if (row.createdAt.getTime() <= cutoff) continue;
    for (const { bucketId, amountArs } of fixedFundingAllocations.parse(row.allocations)) {
      amounts.set(bucketId, (amounts.get(bucketId) ?? money(0)).plus(amountArs));
    }
  }
  return { ...overview, buckets: overview.buckets.map((bucket) => {
    const add = amounts.get(bucket.id);
    if (!add || bucket.isPaymentBucket || bucket.currency !== "ARS") return bucket;
    return { ...bucket, firm: money(bucket.firm).plus(add).toString() };
  }) };
}
