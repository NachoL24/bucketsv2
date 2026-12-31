import type { DashboardAssignment } from "@/server/services/dashboard-overview";

type Bucket = { id: string; currency: "ARS" | "USD"; available: string; isPaymentBucket: boolean };

/** A spending envelope has a signed plan and separately available spending
 * room. In particular, allocations already held for installments are not free. */
export function bucketBudgetBalance(bucket: Bucket, assignment?: DashboardAssignment | null) {
  const plan = !bucket.isPaymentBucket && assignment?.status === "estimated"
    ? assignment.budgetBuckets?.find((row) => row.id === bucket.id)
    : undefined;
  if (plan) {
    const amount = plan.estimatedBudgetArs !== null && Number(plan.estimatedBudgetArs) < 0
      ? plan.estimatedBudgetArs
      : plan.spendableArs;
    return { amount, currency: "ARS" as const, plan, projected: true as const };
  }
  return { amount: bucket.available, currency: bucket.currency, plan: undefined, projected: false as const };
}

export function isBudgetOverspent(bucket: Bucket, assignment?: DashboardAssignment | null, legacyOverspentIds?: readonly string[]) {
  const balance = bucketBudgetBalance(bucket, assignment);
  return balance.projected ? Number(balance.plan.estimatedBudgetArs) < 0
    : legacyOverspentIds ? legacyOverspentIds.includes(bucket.id) : Number(bucket.available) < 0;
}
