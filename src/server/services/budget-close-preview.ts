import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { fxConvert, money, sum } from "@/lib/money";
import type { getOverview } from "./overview";

type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
export type Planned = { cardId: string; bucketId: string; currency: Currency; amount: string; alreadyConsumed: boolean };
export type Protection = {
  protectedAccountIds: string[];
  protectedBuckets: { bucketId: string; backingAccountId?: string }[];
};

const positive = (d: Decimal) => Decimal.max(d, 0);

export type BudgetCurrency = "ARS" | "USD";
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
) {
  const accounts = new Map(overview.accounts.map((a) => [a.id, a]));
  const buckets = new Map(overview.buckets.map((b) => [b.id, b]));
  const protectedAccountIds = new Set(protection.protectedAccountIds);
  const protectedBuckets = new Map(protection.protectedBuckets.map((entry) => [entry.bucketId, entry]));
  if (protectedAccountIds.size !== protection.protectedAccountIds.length ||
      protectedBuckets.size !== protection.protectedBuckets.length) {
    throw new Error("Duplicate protected account or bucket ID.");
  }

  for (const id of protectedAccountIds) {
    const account = accounts.get(id);
    if (!account || account.type === "credit_card") throw new Error("A protected account must be an active owned cash, bank or wallet account.");
  }
  for (const { bucketId, backingAccountId } of protectedBuckets.values()) {
    const bucket = buckets.get(bucketId);
    if (!bucket || bucket.isPaymentBucket) throw new Error("A protected bucket must be an active owned non-payment bucket.");
    if (backingAccountId !== undefined && !protectedAccountIds.has(backingAccountId)) {
      throw new Error("A protected bucket's backing account must be listed in protectedAccountIds.");
    }
  }

  const reference = overview.fxRateUsdArs === null ? null : money(overview.fxRateUsdArs);
  const scenario = options.scenarioRateArsPerUsd === undefined ? null : money(options.scenarioRateArsPerUsd);
  if (scenario && (!scenario.gt(0) || !options.plan)) {
    throw new Error("A simulated reference requires a positive rate and a fixed plan.");
  }
  const rate = scenario ?? (reference?.gt(0) ? reference : null);
  let missingFx = false;
  const budgetValue = (amount: string | Decimal, currency: string) => {
    const value = money(amount);
    if (currency === options.currency || value.isZero()) return value;
    if (currency !== "USD" && currency !== "ARS") throw new Error("Unsupported budget currency.");
    if (!rate) {
      missingFx = true;
      return money("0"); // Aggregates are withheld, never published with this placeholder.
    }
    return fxConvert(value, currency, options.currency, rate);
  };

  const { currentMonth, nextMonth } = localBudgetMonths(asOf, options.timeZone);
  const cash = sum(overview.accounts.filter((a) => a.type !== "credit_card").map((a) => budgetValue(a.balance, a.currency)));
  const protectedBalances = new Map(overview.accounts.filter((a) => protectedAccountIds.has(a.id))
    .map((a) => [a.id, positive(budgetValue(a.balance, a.currency))]));
  const legacyValue = (bucket: Snapshot["buckets"][number]) =>
    budgetValue(bucket.firm, bucket.currency)
      .plus(budgetValue(bucket.reserves.ARS ?? "0", "ARS"))
      .plus(budgetValue(bucket.reserves.USD ?? "0", "USD"));
  const backed = new Map<string, Decimal>();
  let standaloneProtected = money("0");
  for (const { bucketId, backingAccountId } of protectedBuckets.values()) {
    const value = positive(legacyValue(buckets.get(bucketId)!));
    if (backingAccountId) backed.set(backingAccountId, (backed.get(backingAccountId) ?? money("0")).plus(value));
    else standaloneProtected = standaloneProtected.plus(value);
  }
  // A paired bucket is a second view of the funds in its backing account. If its
  // claimed protection exceeds that account, reserve only the unmatched amount too.
  const protectedAmount = sum([...protectedBalances].map(([id, balance]) => Decimal.max(balance, backed.get(id) ?? 0)))
    .plus(standaloneProtected);

  const plannedByCard = new Map<string, Decimal>();
  const plannedByCategory = new Map<string, Decimal>();
  for (const item of planned) {
    const value = budgetValue(item.amount, item.currency);
    plannedByCard.set(item.cardId, (plannedByCard.get(item.cardId) ?? money("0")).plus(value));
    if (!item.alreadyConsumed) {
      plannedByCategory.set(item.bucketId, (plannedByCategory.get(item.bucketId) ?? money("0")).plus(value));
    }
  }

  let postedCardDebt = money("0");
  let extraCardReserve = money("0");
  for (const card of overview.accounts.filter((a) => a.type === "credit_card")) {
    const debt = positive(budgetValue(card.balance, card.currency));
    postedCardDebt = postedCardDebt.plus(debt);
    const paymentBucket = buckets.get(card.paymentBucketId ?? "");
    const reserved = paymentBucket ? legacyValue(paymentBucket) : money("0");
    // The reserve backs the debt/commitment, so only a genuine excess is an additional hold.
    extraCardReserve = extraCardReserve.plus(positive(reserved.minus(debt).minus(plannedByCard.get(card.id) ?? 0)));
  }
  const futureInstallments = sum([...plannedByCard.values()]);
  const contactPayables = sum(overview.netWorth.contactDebtByCurrency.map((row) => budgetValue(row.amount, row.currency)));
  const afterHolds = cash.minus(protectedAmount).minus(postedCardDebt).minus(futureInstallments).minus(extraCardReserve).minus(contactPayables);
  const spendable = positive(afterHolds);
  const ordinary = overview.buckets.filter((b) => !b.isPaymentBucket && !protectedBuckets.has(b.id));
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
    assumptions: [
      "Preview uses today's ledger and simulates no further activity. It is not an actual month-end balance.",
      "Supply the same fixed plan on a later preview to preserve denominations; the legacy proposal is cumulative and not frozen.",
      "Exclude protected accounts and their matching envelopes explicitly. Open receivables are not cash.",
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
      plannedInstallments: value(futureInstallments), contactPayables: value(contactPayables),
      unreleasedLegacyCardReserve: value(extraCardReserve),
    },
  };
}
