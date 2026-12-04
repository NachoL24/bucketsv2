import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { fxConvert, money, sum } from "@/lib/money";
import type { getOverview } from "./overview";

type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
type Planned = { cardId: string; bucketId: string; currency: Currency; amount: string; alreadyConsumed: boolean };
export type CardCoverage = { cardId: string; amount: string };
export type Protection = {
  protectedAccountIds: string[];
  protectedBuckets: { bucketId: string; backingAccountId?: string }[];
};

const positive = (d: Decimal) => Decimal.max(d, 0);

export function summarizeSpendableBudget(overview: Snapshot, planned: Planned[], protection: Protection, confirmed: CardCoverage[] = []) {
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
  const rate = reference?.gt(0) ? reference : null;
  let missingFx = false;
  const ars = (amount: string | Decimal, currency: string) => {
    const value = money(amount);
    if (currency === "ARS" || value.isZero()) return value;
    if (currency !== "USD") throw new Error("Unsupported budget currency.");
    if (!rate) {
      missingFx = true;
      return money("0"); // Aggregates are withheld, never published with this placeholder.
    }
    return fxConvert(value, currency, "ARS", rate);
  };

  const cash = sum(overview.accounts.filter((a) => a.type !== "credit_card").map((a) => ars(a.balance, a.currency)));
  const protectedBalances = new Map(overview.accounts.filter((a) => protectedAccountIds.has(a.id))
    .map((a) => [a.id, positive(ars(a.balance, a.currency))]));
  const bucketValues = new Map(overview.buckets.map((b) => [b.id,
    ars(b.firm, b.currency).plus(ars(b.reserves.ARS ?? "0", "ARS")).plus(ars(b.reserves.USD ?? "0", "USD")),
  ]));
  const backed = new Map<string, Decimal>();
  let standaloneProtected = money("0");
  for (const { bucketId, backingAccountId } of protectedBuckets.values()) {
    const value = positive(bucketValues.get(bucketId)!);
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
    const value = ars(item.amount, item.currency);
    plannedByCard.set(item.cardId, (plannedByCard.get(item.cardId) ?? money("0")).plus(value));
    if (!item.alreadyConsumed) {
      plannedByCategory.set(item.bucketId, (plannedByCategory.get(item.bucketId) ?? money("0")).plus(value));
    }
  }

  let postedCardDebt = money("0");
  let extraCardReserve = money("0");
  let externalCoverage = money("0");
  const confirmedByCard = new Map<string, Decimal>();
  for (const item of confirmed) {
    confirmedByCard.set(item.cardId, (confirmedByCard.get(item.cardId) ?? money("0")).plus(item.amount));
  }
  for (const card of overview.accounts.filter((a) => a.type === "credit_card")) {
    const debt = positive(ars(card.balance, card.currency));
    postedCardDebt = postedCardDebt.plus(debt);
    const reserved = bucketValues.get(card.paymentBucketId ?? "") ?? money("0");
    // The reserve backs the debt/commitment, so only a genuine excess is an additional hold.
    const grossCommitment = debt.plus(plannedByCard.get(card.id) ?? 0);
    extraCardReserve = extraCardReserve.plus(positive(reserved.minus(grossCommitment)));
    const eligible = ars(confirmedByCard.get(card.id) ?? "0", card.currency);
    // Do not release money already explicitly reserved; reduce only the unpaid gap.
    externalCoverage = externalCoverage.plus(Decimal.min(debt, positive(eligible), positive(grossCommitment.minus(reserved))));
  }
  const futureInstallments = sum([...plannedByCard.values()]);
  const contactPayables = sum(overview.netWorth.contactDebtByCurrency.map((row) => ars(row.amount, row.currency)));
  const afterHolds = cash.minus(protectedAmount).minus(postedCardDebt).minus(futureInstallments).minus(extraCardReserve).minus(contactPayables).plus(externalCoverage);
  const spendable = positive(afterHolds);
  const ordinaryBuckets = overview.buckets.filter((b) => !b.isPaymentBucket && !protectedBuckets.has(b.id))
    .map((b) => ({ bucket: b, budget: bucketValues.get(b.id)!,
      operating: positive(bucketValues.get(b.id)!.minus(plannedByCategory.get(b.id) ?? 0)) }));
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
      spendableArs: !operating.isZero() && !overAllocated.isZero() ? null : value(operating),
    })),
    deductions: {
      protectedArs: value(protectedAmount), postedCardDebtArs: value(postedCardDebt),
      confirmedCardCoverageArs: value(externalCoverage),
      plannedInstallmentsArs: value(futureInstallments), extraCardReserveArs: value(extraCardReserve),
      contactPayablesArs: value(contactPayables),
    },
    caveats: [
      "Protection uses only the explicit selection; other assets remain included.",
      "Open receivables are not cash. Eligible confirmed coverage lowers only the matched own-funds card hold. Contact payables are held gross until settled.",
      "Existing cumulative bucket balances are used; this query does not close or reset a month.",
      "An unlinked manual charge can be counted separately from a matching planned installment. Link them explicitly; matches are not inferred.",
      ...(missingFx ? ["Set a valid ARS-per-USD reference to calculate these estimates."] : []),
      ...(!missingFx && !overAllocated.isZero() ? ["Not all planned envelopes are covered; no coverage priority is assumed."] : []),
    ],
  };
}
