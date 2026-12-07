import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { money, sum } from "@/lib/money";
import type { getOverview } from "./overview";
import type { ContactOffsetPreview } from "./budget-contact-offset";

import { computeBudgetHolds, type BudgetCurrency, type CardCoverage, type Planned, type Protection } from "./budget-holds";

export type { BudgetCurrency, Planned, Protection } from "./budget-holds";
type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
const positive = (d: Decimal) => Decimal.max(d, 0);

export type BudgetPlan = { currency: BudgetCurrency; month: string; envelopes: { bucketId: string; remaining: string }[] };

export function localBudgetMonths(asOf: Date, timeZone: string) {
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone, year: "numeric", month: "2-digit",
  }).formatToParts(asOf);
  const year = Number(dateParts.find((p) => p.type === "year")?.value);
  const month = Number(dateParts.find((p) => p.type === "month")?.value);
  const monthLabel = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  const currentMonth = monthLabel(year, month);
  const nextMonth = month === 12 ? monthLabel(year + 1, 1) : monthLabel(year, month + 1);
  return { currentMonth, nextMonth };
}

export function previewBudgetClose(
  overview: Snapshot,
  planned: Planned[],
  protection: Protection,
  options: { currency: BudgetCurrency; timeZone: string; plan?: BudgetPlan; scenarioRateArsPerUsd?: string },
  asOf: Date,
  confirmed: CardCoverage[] = [],
  agreedOffset?: ContactOffsetPreview | ContactOffsetPreview[],
) {
  const { currentMonth, nextMonth } = localBudgetMonths(asOf, options.timeZone);
  if (options.scenarioRateArsPerUsd !== undefined && !options.plan) {
    throw new Error("A simulated reference requires a positive rate and a fixed plan.");
  }
  const { rate, scenario, legacyValue, ordinary, plannedByCategory, spendable, afterHolds,
    protectedAmount, postedCardDebt, externalCoverage, futureInstallments, contactPayables, extraCardReserve,
    contactBudgetPositions, offsetUsed, isValuationIncomplete } = computeBudgetHolds(overview, planned, protection, options.currency, confirmed, options.scenarioRateArsPerUsd, agreedOffset);
  const draft = options.plan === undefined;
  if (options.plan && (options.plan.currency !== options.currency || options.plan.month !== currentMonth)) {
    throw new Error("The fixed plan must match the budget currency and current local month.");
  }
  const fixedPlan = new Map(options.plan?.envelopes.map((row) => [row.bucketId, money(row.remaining)]) ?? []);
  if (fixedPlan.size !== (options.plan?.envelopes.length ?? 0)) throw new Error("Duplicate envelope in budget plan.");
  const ordinaryIds = new Set(ordinary.map((b) => b.id));
  if ([...fixedPlan.keys()].some((id) => !ordinaryIds.has(id))) {
    throw new Error("Budget plan contains an unknown, protected or payment envelope.");
  }
  // Legacy values are a proposal only. A supplied plan is authoritative in the
  // selected currency and is never revalued or charged for an installment again.
  const rows = ordinary.map((b) => ({
    bucketId: b.id, name: b.name,
    remaining: draft
      ? legacyValue(b).minus(plannedByCategory.get(b.id) ?? 0)
      : fixedPlan.get(b.id) ?? money("0"),
  }));
  const missingFx = isValuationIncomplete();
  const assigned = sum(rows.map((row) => positive(row.remaining)));
  const gap = positive(assigned.minus(spendable));
  const before = positive(spendable.minus(assigned));
  const value = (amount: Decimal) => missingFx ? null : amount.toString();
  const fixedValue = (amount: Decimal) => draft ? value(amount) : amount.toString();

  return {
    mode: "read_only" as const,
    asOf: asOf.toISOString(), timeZone: options.timeZone,
    currentMonth, nextMonth, currency: options.currency,
    reference: { arsPerUsd: rate?.toString() ?? null, source: scenario ? "scenario" as const : "user_entered" as const },
    planSource: draft ? "legacy_proposal_not_a_monthly_snapshot" : "fixed_single_currency",
    reusablePlan: draft && missingFx ? null
      : { currency: options.currency, month: currentMonth,
        envelopes: rows.map(({ bucketId, remaining }) => ({ bucketId, remaining: remaining.toFixed() })) },
    valuationIncomplete: missingFx,
    contactBudgetPositions, // Native amounts, no conversion between contacts or currencies.
    assumptions: [
      "Preview uses today's ledger and simulates no further activity. It is not an actual month-end balance.",
      "Supply the same fixed plan on a later preview to preserve denominations; the legacy proposal is cumulative and not frozen.",
      "Eligible saved reimbursements reduce the amount you need to reserve today; they do not add cash or reduce posted card debt.",
      "Exclude protected accounts and their matching envelopes explicitly. Open receivables are not cash.",
      contactBudgetPositions === null
        ? "Person-level balances are unavailable for this snapshot; aggregate payables are held conservatively."
        : "Contact payables are netted only within each person and currency. Credit used to offset a payable cannot also fund a card hold.",
      "Unlinked manual card charges may overlap with planned installments; reconcile them before applying any close.",
      "Legacy card reserve above linked commitments remains withheld until reconciled; no reserve is released or moved.",
    ],
    close: {
      totalSpendableBefore: value(spendable),
      totalSpendableAfter: value(spendable),
      toAssignBefore: value(before),
      toAssignAfter: value(spendable),
      plannedAssignmentsCleared: fixedValue(assigned),
      increaseInToAssign: value(spendable.minus(before)),
      planCoverageGapBefore: value(gap),
      realObligationShortfall: value(positive(afterHolds.negated())),
      envelopes: rows.map((row) => ({
        bucketId: row.bucketId, name: row.name, remainingBefore: fixedValue(row.remaining),
        planReleased: fixedValue(positive(row.remaining)), archivedNegative: fixedValue(positive(row.remaining.negated())),
        spendableBefore: !gap.isZero() && row.remaining.gt(0) ? null : value(positive(row.remaining)),
        openingBalance: "0",
      })),
    },
    carried: {
      protected: value(protectedAmount), postedCardDebt: value(postedCardDebt),
      confirmedCardCoverage: value(externalCoverage), plannedInstallments: value(futureInstallments), contactPayables: value(contactPayables),
      unreleasedLegacyCardReserve: value(extraCardReserve), contactOffsetRelease: value(offsetUsed),
    },
  };
}
