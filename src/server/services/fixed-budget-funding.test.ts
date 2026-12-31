import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { attributeFixedBudgetReleases, nativeBudgetReleasedArs, planFixedBudgetRelease, readActiveFixedBudgetAllocations } from "./fixed-budget-funding";

const source = "00000000-0000-4000-8000-000000000001";
const target = "00000000-0000-4000-8000-000000000002";
const old = new Date("2026-11-30T23:59:00Z");
const cutoff = new Date("2026-12-01T00:00:00Z");
const later = new Date("2026-12-02T00:00:00Z");
const asOf = new Date("2026-12-03T00:00:00Z");
const allocation = (bucketId: string, amountArs: string, createdAt: Date) => ({ bucketId, amountArs, createdAt });
const row = (createdAt: Date, allocations: ReturnType<typeof attributeFixedBudgetReleases>) => ({ createdAt, allocations });
const overview = { buckets: [{ id: source, isPaymentBucket: false }, { id: target, isPaymentBucket: false }] } as Parameters<typeof planFixedBudgetRelease>[0];
const tx = (rows: ReturnType<typeof row>[], closes: unknown[] = [], restarts: unknown[] = []) => ({
  fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue(rows) },
  budgetMonthClose: { findMany: vi.fn().mockResolvedValue(closes) },
  budgetReset: { findMany: vi.fn().mockResolvedValue(restarts) },
}) as unknown as Prisma.TransactionClient;

describe("fixed budget release attribution", () => {
  it("releases prior-month grants with the withdrawals that consumed them, without dropping new grants or the reassignment target", async () => {
    const grants = [allocation(source, "100", old), allocation(source, "60", cutoff)];
    const release = attributeFixedBudgetReleases([{ bucketId: source, amountArs: "-120" }, { bucketId: target, amountArs: "120" }], grants);
    const rows = [row(old, [{ bucketId: source, amountArs: "100" }]), row(cutoff, [{ bucketId: source, amountArs: "60" }]), row(later, release)];
    const active = await readActiveFixedBudgetAllocations(tx(rows), "owner", asOf);
    const plan = planFixedBudgetRelease(overview, active, cutoff, new Set(), false);
    expect(plan.retained).toEqual([allocation(source, "60", cutoff), allocation(source, "-20", cutoff), allocation(target, "120", later)]);
    const confirmed = { cutoff, snapshot: { fixedFundingReleaseBucketIds: plan.bucketIds } };
    expect(await readActiveFixedBudgetAllocations(tx(rows, [confirmed]), "owner", asOf)).toEqual(plan.retained);
    const next = attributeFixedBudgetReleases([{ bucketId: source, amountArs: "-40" }], plan.retained);
    expect(next[0].releaseOrigins).toEqual([{ createdAt: cutoff.toISOString(), amountArs: "40" }]);
  });

  it("rebases the portion returned from native budget that a late close also removes", async () => {
    const rows = [row(later, attributeFixedBudgetReleases([{ bucketId: source, amountArs: "-140" }], []))];
    const active = await readActiveFixedBudgetAllocations(tx(rows), "owner", asOf);
    const nativeReleased = nativeBudgetReleasedArs([{ bucketId: source, currency: "ARS", amount: "-100" }], null);
    const plan = planFixedBudgetRelease(overview, active, cutoff, new Set(), false, nativeReleased);
    expect(plan.retained).toEqual([{ ...allocation(source, "-40", later), nativeRelease: true }]);
    const confirmed = { cutoff, snapshot: { fixedFundingReleaseBucketIds: plan.bucketIds, fixedFundingNativeReleaseRebases: plan.nativeRebases } };
    expect(await readActiveFixedBudgetAllocations(tx(rows, [confirmed]), "owner", asOf)).toEqual(plan.retained);
    expect(planFixedBudgetRelease(overview, active, cutoff, new Set([source]), false, nativeReleased).retained).toEqual(active);
    expect(planFixedBudgetRelease(overview, active, later, new Set(), true).retained).toEqual([]);
    const earlier = { ...allocation(source, "-60", old), nativeRelease: true as const };
    const subsequent = { ...allocation(source, "-60", later), nativeRelease: true as const };
    expect(planFixedBudgetRelease(overview, [earlier, subsequent], cutoff, new Set(), false, nativeReleased).retained)
      .toEqual([{ ...subsequent, amountArs: "-20" }]);
  });
});
