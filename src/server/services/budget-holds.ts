import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { fxConvert, money, sum } from "@/lib/money";
import type { getOverview } from "./overview";
import type { ContactOffsetPreview } from "./budget-contact-offset";

type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
export type Planned = { cardId: string; bucketId: string; currency: Currency; amount: string; alreadyConsumed: boolean };
export type Protection = {
  protectedAccountIds: string[];
  protectedBuckets: { bucketId: string; backingAccountId?: string }[];
};

const positive = (d: Decimal) => Decimal.max(d, 0);

export type BudgetCurrency = "ARS" | "USD";
export type CardCoverage = { cardId: string; amount: string };

export function computeBudgetHolds(
  overview: Snapshot, planned: Planned[], protection: Protection,
  budgetCurrency: BudgetCurrency, confirmed: CardCoverage[], scenarioRateArsPerUsd?: string,
  agreedOffset?: ContactOffsetPreview | ContactOffsetPreview[],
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
  const scenario = scenarioRateArsPerUsd === undefined ? null : money(scenarioRateArsPerUsd);
  if (scenario && !scenario.gt(0)) {
    throw new Error("A simulated reference requires a positive rate and a fixed plan.");
  }
  const rate = scenario ?? (reference?.gt(0) ? reference : null);
  let missingFx = false;
  const budgetValue = (amount: string | Decimal, currency: string) => {
    const value = money(amount);
    if (currency === budgetCurrency || value.isZero()) return value;
    if (currency !== "USD" && currency !== "ARS") throw new Error("Unsupported budget currency.");
    if (!rate) {
      missingFx = true;
      return money("0"); // Aggregates are withheld, never published with this placeholder.
    }
    return fxConvert(value, currency, budgetCurrency, rate);
  };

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
  let externalCoverage = money("0");
  const confirmedByCard = new Map<string, Decimal>();
  for (const item of confirmed) {
    confirmedByCard.set(item.cardId, (confirmedByCard.get(item.cardId) ?? money("0")).plus(item.amount));
  }
  for (const card of overview.accounts.filter((a) => a.type === "credit_card")) {
    const debt = positive(budgetValue(card.balance, card.currency));
    postedCardDebt = postedCardDebt.plus(debt);
    const paymentBucket = buckets.get(card.paymentBucketId ?? "");
    const reserved = paymentBucket ? legacyValue(paymentBucket) : money("0");
    // The reserve backs the debt/commitment, so only a genuine excess is an additional hold.
    const grossCommitment = debt.plus(plannedByCard.get(card.id) ?? 0);
    extraCardReserve = extraCardReserve.plus(positive(reserved.minus(grossCommitment)));
    const eligible = budgetValue(confirmedByCard.get(card.id) ?? "0", card.currency);
    externalCoverage = externalCoverage.plus(Decimal.min(debt, positive(eligible), positive(grossCommitment.minus(reserved))));
  }
  const futureInstallments = sum([...plannedByCard.values()]);
  const contactBudgetPositions = overview.netWorth.contactBudgetByPerson;
  let offsetUsed = money("0");
  let contactPayables: Decimal;
  if (contactBudgetPositions !== undefined) {
    // Settling an offset reduces both sides equally. The per-contact net is
    // already inclusive, so do not release a saved offset a second time.
    contactPayables = sum(contactBudgetPositions.map((row) =>
      budgetValue(positive(money(row.netPayable)), row.currency)));
  } else {
    // Compatibility with aggregate-only snapshots. Never infer matching parties
    // from gross currency totals; only previously verified offsets apply here.
    const offsets = Array.isArray(agreedOffset) ? agreedOffset : agreedOffset ? [agreedOffset] : [];
    const byContactAndCurrency = new Map(offsets.map((offset) => [`${offset.contactId}:${offset.currency}`, offset]));
    contactPayables = sum(overview.netWorth.contactDebtByCurrency.map((row) => {
      const eligible = sum([...byContactAndCurrency.values()]
        .filter((offset) => offset.currency === row.currency).map((offset) => money(offset.released)));
      const payable = positive(money(row.amount));
      const reduction = Decimal.min(payable, positive(eligible));
      offsetUsed = offsetUsed.plus(budgetValue(reduction, row.currency));
      return budgetValue(payable.minus(reduction), row.currency);
    }));
  }
  const afterHolds = cash.minus(protectedAmount).minus(postedCardDebt).minus(futureInstallments).minus(extraCardReserve).minus(contactPayables).plus(externalCoverage);
  const spendable = positive(afterHolds);
  return {
    rate, scenario, legacyValue, isValuationIncomplete: () => missingFx,
    protectedAmount, postedCardDebt, externalCoverage, futureInstallments,
    contactPayables, contactBudgetPositions: contactBudgetPositions ?? null, offsetUsed, extraCardReserve, afterHolds, spendable,
    ordinary: overview.buckets.filter((bucket) => !bucket.isPaymentBucket && !protectedBuckets.has(bucket.id)),
    plannedByCategory,
  };
}
