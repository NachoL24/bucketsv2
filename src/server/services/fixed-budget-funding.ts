import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { money } from "@/lib/money";
import type { getOverview } from "./overview";

type Overview = Awaited<ReturnType<typeof getOverview>>;

export const fixedFundingAllocations = z.array(z.object({
  bucketId: z.string().uuid(),
  amountArs: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).pipe(z.string().refine((value) => money(value).gt(0))),
}).strict()).min(1).max(100);

// Only persisted audit receipts may contain negative adjustments. The public
// funding input above remains strictly positive.
const storedFixedBudgetAdjustments = z.array(z.object({
  bucketId: z.string().uuid(),
  amountArs: z.string().regex(/^-?\d{1,14}(?:\.\d{1,4})?$/).refine(value => !money(value).isZero()),
}).strict()).min(1).max(100);
type ActiveAllocation = z.infer<typeof storedFixedBudgetAdjustments>[number] & { createdAt: Date };

const releaseSnapshot = z.object({ fixedFundingReleaseBucketIds: z.array(z.string().uuid()).optional() });
type CutoffReceipt = { cutoff: Date; snapshot: unknown; inclusive: boolean };

function releasedThroughByBucket(receipts: readonly CutoffReceipt[]) {
  const through = new Map<string, number>();
  for (const { cutoff, snapshot, inclusive } of receipts) {
    const decoded = releaseSnapshot.parse(snapshot);
    // Older receipts predate fixed funding and did not release any of it.
    for (const id of decoded.fixedFundingReleaseBucketIds ?? []) {
      through.set(id, Math.max(through.get(id) ?? -Infinity, cutoff.getTime() + (inclusive ? 1 : 0)));
    }
  }
  return through;
}

export async function readActiveFixedBudgetAllocations(
  tx: Prisma.TransactionClient, userId: string, asOf: Date,
): Promise<ActiveAllocation[]> {
  const rows = await tx.fixedBudgetFunding.findMany({
    where: { userId, createdAt: { lte: asOf } }, select: { allocations: true, createdAt: true },
  });
  if (rows.length === 0) return [];
  const receipts = { where: { userId, cutoff: { lte: asOf } }, select: { cutoff: true, snapshot: true } } as const;
  const [closes, restarts] = await Promise.all([
    tx.budgetMonthClose.findMany(receipts), tx.budgetReset.findMany(receipts),
  ]);
  const released = releasedThroughByBucket([
    ...closes.map((row) => ({ ...row, inclusive: false })),
    ...restarts.map((row) => ({ ...row, inclusive: true })),
  ]);
  return rows.flatMap(({ allocations, createdAt }) => storedFixedBudgetAdjustments.parse(allocations)
    .filter(({ bucketId }) => createdAt.getTime() >= (released.get(bucketId) ?? -Infinity))
    .map((allocation) => ({ ...allocation, createdAt })));
}

export function planFixedBudgetRelease(
  overview: Overview, allocations: readonly ActiveAllocation[], cutoff: Date, protectedIds: ReadonlySet<string>, inclusive: boolean,
) {
  const eligible = new Set(overview.buckets.filter((bucket) => !bucket.isPaymentBucket &&
    !protectedIds.has(bucket.id)).map(({ id }) => id));
  const coveredByCutoff = (row: ActiveAllocation) => eligible.has(row.bucketId) &&
    (inclusive ? row.createdAt <= cutoff : row.createdAt < cutoff);
  const bucketIds = [...new Set(allocations.filter(coveredByCutoff).map(({ bucketId }) => bucketId))].sort();
  return { bucketIds, retained: allocations.filter((row) => !coveredByCutoff(row)) };
}

/** Projection only. Native slices stay untouched for cash and payment tools. */
export function applyFixedBudgetAllocations<T extends Pick<Overview, "buckets">>(overview: T, allocations: readonly { bucketId: string; amountArs: string }[]): T {
  if (!allocations.length) return overview;
  const amounts = new Map<string, ReturnType<typeof money>>();
  for (const { bucketId, amountArs } of allocations) {
    amounts.set(bucketId, (amounts.get(bucketId) ?? money(0)).plus(amountArs));
  }
  return { ...overview, buckets: overview.buckets.map((bucket) => {
    const add = amounts.get(bucket.id);
    if (!add || bucket.isPaymentBucket) return bucket;
    if (bucket.currency === "ARS") return { ...bucket, firm: money(bucket.firm).plus(add).toString() };
    // An ordinary USD envelope may also receive fixed ARS budget. Keep the
    // virtual amount in ARS in this projection: FX changes must not reprice it.
    return { ...bucket, reserves: { ...bucket.reserves, ARS: money(bucket.reserves.ARS ?? "0").plus(add).toString() } };
  }) };
}

export async function overlayFixedBudgetFunding(
  tx: Prisma.TransactionClient, userId: string, overview: Overview, asOf: Date,
): Promise<Overview> {
  return applyFixedBudgetAllocations(overview, await readActiveFixedBudgetAllocations(tx, userId, asOf));
}
