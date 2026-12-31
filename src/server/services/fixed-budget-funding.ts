import Decimal from "decimal.js";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { fxConvert, money } from "@/lib/money";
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
  releaseOrigins: z.array(z.object({
    createdAt: z.string().datetime(),
    amountArs: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine(value => money(value).gt(0)),
  }).strict()).optional(),
}).strict()).min(1).max(100);
type StoredAllocation = z.infer<typeof storedFixedBudgetAdjustments>[number];
type ActiveAllocation = Pick<StoredAllocation, "bucketId" | "amountArs"> & { createdAt: Date; nativeRelease?: true };

// A release consumes old fixed assignments first. Its effective portions carry
// the originating assignment's timestamp, not the release receipt's timestamp.
// Preserve the original receipt amount for audit and idempotency.
export function attributeFixedBudgetReleases(
  allocations: readonly Pick<StoredAllocation, "bucketId" | "amountArs">[],
  active: readonly ActiveAllocation[],
): StoredAllocation[] {
  const byBucket = new Map<string, Map<number, ReturnType<typeof money>>>();
  for (const row of active) {
    if (row.nativeRelease) continue;
    const lots = byBucket.get(row.bucketId) ?? new Map();
    const time = row.createdAt.getTime();
    lots.set(time, (lots.get(time) ?? money(0)).plus(row.amountArs));
    byBucket.set(row.bucketId, lots);
  }
  return allocations.map(allocation => {
    if (!money(allocation.amountArs).isNegative()) return allocation;
    let remaining = money(allocation.amountArs).negated();
    const releaseOrigins: NonNullable<StoredAllocation["releaseOrigins"]> = [];
    const lots = [...(byBucket.get(allocation.bucketId) ?? new Map<number, ReturnType<typeof money>>())].sort(([a], [b]) => a - b);
    // The unmatched portion is a withdrawal from the native budget, not
    // from a fixed assignment; keep it dated at the release itself.
    for (const [time, amount] of lots) {
      if (!amount.gt(0) || !remaining.gt(0)) continue;
      const part = amount.lt(remaining) ? amount : remaining;
      releaseOrigins.push({ createdAt: new Date(time).toISOString(), amountArs: part.toString() });
      remaining = remaining.minus(part);
    }
    return { ...allocation, releaseOrigins };
  });
}

function effectiveAllocations(allocation: StoredAllocation, createdAt: Date): ActiveAllocation[] {
  const { bucketId, amountArs, releaseOrigins } = allocation;
  if (!releaseOrigins?.length) return [{ bucketId, amountArs, createdAt, ...(money(amountArs).isNegative() ? { nativeRelease: true as const } : {}) }];
  if (!money(amountArs).isNegative() || releaseOrigins.some(origin => new Date(origin.createdAt) > createdAt)) {
    throw new Error("Invalid fixed budget release origins");
  }
  const result: ActiveAllocation[] = releaseOrigins.map(origin => ({
    bucketId, amountArs: money(origin.amountArs).negated().toString(), createdAt: new Date(origin.createdAt),
  }));
  const remaining = result.reduce((total, row) => total.minus(row.amountArs), money(amountArs));
  if (remaining.gt(0)) throw new Error("Invalid fixed budget release amount");
  if (!remaining.isZero()) result.push({ bucketId, amountArs: remaining.toString(), createdAt, nativeRelease: true });
  return result;
}

const nativeRebaseSchema = z.object({
  bucketId: z.string().uuid(), createdAt: z.string().datetime(),
  amountArs: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine(value => money(value).gt(0)),
});
type NativeRebase = z.infer<typeof nativeRebaseSchema>;
const releaseSnapshot = z.object({
  fixedFundingReleaseBucketIds: z.array(z.string().uuid()).optional(),
  fixedFundingNativeReleaseRebases: z.array(nativeRebaseSchema).optional(),
});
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
  const allReceipts = [
    ...closes.map((row) => ({ ...row, inclusive: false })),
    ...restarts.map((row) => ({ ...row, inclusive: true })),
  ];
  const released = releasedThroughByBucket(allReceipts);
  let active = rows.flatMap(({ allocations, createdAt }) => storedFixedBudgetAdjustments.parse(allocations)
    .flatMap(allocation => effectiveAllocations(allocation, createdAt))
    .filter(row => row.createdAt.getTime() >= (released.get(row.bucketId) ?? -Infinity)));
  for (const receipt of allReceipts.sort((a,b) => +a.cutoff - +b.cutoff)) {
    active = applyNativeRebases(active, releaseSnapshot.parse(receipt.snapshot).fixedFundingNativeReleaseRebases ?? []);
  }
  return active;
}

// Native releases have no fixed grant to cancel. If a late close also
// removes the underlying native plan, cancel only the overlapping portion;
// keep any release of newer funds. Persist that exact rebase in the receipt.
function applyNativeRebases(rows: readonly ActiveAllocation[], rebases: readonly NativeRebase[]) {
  const amounts = new Map<string, ReturnType<typeof money>>();
  const key = (id: string, date: string) => id + ":" + date;
  for (const row of rebases) {
    const k = key(row.bucketId, row.createdAt);
    amounts.set(k, (amounts.get(k) ?? money(0)).plus(row.amountArs));
  }
  return rows.flatMap(row => {
    if (!row.nativeRelease) return [row];
    const k = key(row.bucketId, row.createdAt.toISOString());
    const amount = amounts.get(k) ?? money(0);
    const negative = money(row.amountArs).negated();
    const part = amount.lt(negative) ? amount : negative;
    amounts.set(k, amount.minus(part));
    const remaining = part.minus(negative);
    return remaining.isZero() ? [] : [{ ...row, amountArs: remaining.toString() }];
  });
}

export function nativeBudgetReleasedArs(
  offsets: readonly { bucketId: string; currency: string; amount: string }[],
  rate: ReturnType<typeof money> | null,
) {
  const amounts = new Map<string, ReturnType<typeof money>>();
  for (const { bucketId, currency, amount } of offsets) {
    if (currency !== "ARS" && !rate) continue; // valuation blockers prevent confirmation
    const ars = currency === "ARS" ? money(amount) : fxConvert(money(amount), currency, "ARS", rate!);
    amounts.set(bucketId, (amounts.get(bucketId) ?? money(0)).minus(ars));
  }
  return amounts;
}

export function planFixedBudgetRelease(
  overview: Overview, allocations: readonly ActiveAllocation[], cutoff: Date, protectedIds: ReadonlySet<string>, inclusive: boolean,
  nativeReleased = new Map<string, ReturnType<typeof money>>(),
) {
  const eligible = new Set(overview.buckets.filter((bucket) => !bucket.isPaymentBucket &&
    !protectedIds.has(bucket.id)).map(({ id }) => id));
  const coveredByCutoff = (row: ActiveAllocation) => eligible.has(row.bucketId) &&
    (inclusive ? row.createdAt <= cutoff : row.createdAt < cutoff);
  const bucketIds = [...new Set(allocations.filter(coveredByCutoff).map(({ bucketId }) => bucketId))].sort();
  const retained = allocations.filter((row) => !coveredByCutoff(row));
  const remainingNative = new Map(nativeReleased);
  // The earlier native withdrawals disappear with this cutoff already.
  // They consume part of the old native assignment that the close removes.
  for (const row of allocations.filter(row => row.nativeRelease && coveredByCutoff(row))) {
    remainingNative.set(row.bucketId, (remainingNative.get(row.bucketId) ?? money(0)).plus(row.amountArs));
  }
  const nativeRebases: NativeRebase[] = [];
  for (const row of retained.filter(row => row.nativeRelease && eligible.has(row.bucketId))
    .sort((a,b) => +a.createdAt - +b.createdAt)) {
    const room = remainingNative.get(row.bucketId) ?? money(0);
    if (!room.gt(0)) continue;
    const negative = money(row.amountArs).negated();
    const part = (room.lt(negative) ? room : negative).toDecimalPlaces(4, Decimal.ROUND_DOWN);
    if (!part.gt(0)) continue;
    nativeRebases.push({ bucketId: row.bucketId, createdAt: row.createdAt.toISOString(), amountArs: part.toString() });
    remainingNative.set(row.bucketId, room.minus(part));
  }
  return { bucketIds, retained: applyNativeRebases(retained, nativeRebases), nativeRebases };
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
