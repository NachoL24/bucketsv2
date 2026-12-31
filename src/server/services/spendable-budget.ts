import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { sum } from "@/lib/money";
import type { getOverview } from "./overview";
import type { ContactOffsetPreview } from "./budget-contact-offset";

import { computeBudgetHolds, type CardCoverage, type Planned, type Protection } from "./budget-holds";

export type { CardCoverage, Protection } from "./budget-holds";
type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
const positive = (d: Decimal) => Decimal.max(d, 0);

export function summarizeSpendableBudget(overview: Snapshot, planned: Planned[], protection: Protection, confirmed: CardCoverage[] = [], agreedOffset?: ContactOffsetPreview | ContactOffsetPreview[]) {
  const { rate, legacyValue, ordinary, plannedByCategory, spendable, afterHolds,
    protectedAmount, postedCardDebt, externalCoverage, futureInstallments, contactPayables, extraCardReserve,
    contactBudgetPositions, offsetUsed, isValuationIncomplete } = computeBudgetHolds(overview, planned, protection, "ARS", confirmed, undefined, agreedOffset);
  const bucketValues = new Map(overview.buckets.map((b) => [b.id, legacyValue(b)]));
  const ordinaryBuckets = ordinary
    .map((b) => ({ bucket: b, budget: bucketValues.get(b.id)!,
      operating: positive(bucketValues.get(b.id)!.minus(plannedByCategory.get(b.id) ?? 0)) }));
  const missingFx = isValuationIncomplete();
  const assigned = sum(ordinaryBuckets.map((row) => row.operating));
  const overAllocated = positive(assigned.minus(spendable));
  const value = (amount: Decimal) => missingFx ? null : amount.toString();

  return {
    currency: "ARS" as const,
    estimate: { type: "estimated", referenceArsPerUsd: rate?.toString() ?? null, referenceSource: "user_entered", referenceAsOf: null },
    totalSpendableArs: value(spendable),
    toAssignArs: value(positive(spendable.minus(assigned))),
    missingCoverageArs: value(overAllocated),
    shortfallBeforeSpendingArs: value(positive(afterHolds.negated())),
    buckets: ordinaryBuckets.map(({ bucket, budget, operating }) => ({
      id: bucket.id, name: bucket.name, nativeCurrency: bucket.currency, nativeAvailable: bucket.available,
      estimatedBudgetArs: value(budget),
      releasableArs: value(operating), // planned allocation excluding commitments, even if not fully cash-backed
      spendableArs: !operating.isZero() && !overAllocated.isZero() ? null : value(operating),
    })),
    deductions: {
      protectedArs: value(protectedAmount), postedCardDebtArs: value(postedCardDebt),
      confirmedCardCoverageArs: value(externalCoverage),
      plannedInstallmentsArs: value(futureInstallments), extraCardReserveArs: value(extraCardReserve),
      contactPayablesArs: value(contactPayables), contactOffsetReleaseArs: value(offsetUsed),
    },
    contactBudgetPositions, // Native amounts, no conversion between contacts or currencies.
    caveats: [
      "Protection uses only the explicit selection; other assets remain included.",
      "Open receivables are not cash. Eligible confirmed coverage lowers only the matched own-funds card hold.",
      contactBudgetPositions === null
        ? "Person-level balances are unavailable for this snapshot; aggregate payables are held conservatively."
        : "Contact payables are netted only within each person and currency. Credit used to offset a payable cannot also fund a card hold.",
      "Existing cumulative bucket balances are used; this query does not close or reset a month.",
      "An unlinked manual charge can be counted separately from a matching planned installment. Link them explicitly; matches are not inferred.",
      ...(missingFx ? ["Set a valid ARS-per-USD reference to calculate these estimates."] : []),
      ...(!missingFx && !overAllocated.isZero() ? ["Not all planned envelopes are covered; no coverage priority is assumed."] : []),
    ],
  };
}
