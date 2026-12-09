import Decimal from "decimal.js";
import type { Currency } from "@prisma/client";

import { fxConvert, money, sum } from "@/lib/money";
import type { getOverview } from "./overview";
import type { ContactOffsetPreview } from "./budget-contact-offset";

type Snapshot = Pick<Awaited<ReturnType<typeof getOverview>>, "accounts" | "buckets" | "netWorth" | "fxRateUsdArs">;
export type Planned = { cardId: string; bucketId: string; currency: Currency; amount: string; alreadyConsumed: boolean; reserved?: { currency: Currency; amount: string } };
export type Protection = {
  protectedAccountIds: string[];
  protectedBuckets: { bucketId: string; backingAccountId?: string }[];
};

const positive = (d: Decimal) => Decimal.max(d, 0);

export type BudgetCurrency = "ARS" | "USD";
export type CardCoverage = {
  cardId: string;
  amount: string;
  contactCredit?: { contactId: string; amount: string };
};

// Allocate the confirmed funding to card holds and to nothing else. A linked
// portion competes for both the card's unpaid limit and the portion of that
// person's native-currency credit not already needed to net their payables.
// An augmenting path can move a credit to another eligible card when that
// preserves more coverage; arithmetic stays in Decimal throughout.
function uniqueCardCoverage(
  cards: { limit: Decimal; unrestricted: Decimal; linked: { key: string; amount: Decimal }[] }[],
  contactLimits: Map<string, Decimal>,
): Decimal {
  type Edge = { to: number; back: number; amount: Decimal };
  const graph: Edge[][] = [[], []];
  const addNode = () => graph.push([]) - 1;
  const add = (from: number, to: number, amount: Decimal) => {
    if (!amount.gt(0)) return;
    graph[from]!.push({ to, amount, back: graph[to]!.length });
    graph[to]!.push({ to: from, amount: money("0"), back: graph[from]!.length - 1 });
  };
  const [source, sink] = [0, 1];
  const contacts = new Map<string, number>();
  for (const [key, limit] of contactLimits) {
    const node = addNode();
    contacts.set(key, node);
    add(node, sink, limit);
  }
  for (const card of cards) {
    const node = addNode();
    add(source, node, card.limit);
    add(node, sink, card.unrestricted);
    for (const claim of card.linked) add(node, contacts.get(claim.key) ?? sink, claim.amount);
  }

  let total = money("0");
  for (;;) {
    const previous = new Map<number, { node: number; edge: Edge }>();
    const queue = [source];
    for (let i = 0; i < queue.length && !previous.has(sink); i++) {
      const node = queue[i]!;
      for (const edge of graph[node]!) {
        if (edge.to === source || !edge.amount.gt(0) || previous.has(edge.to)) continue;
        previous.set(edge.to, { node, edge });
        queue.push(edge.to);
      }
    }
    if (!previous.has(sink)) return total;
    const path: { node: number; edge: Edge }[] = [];
    for (let node = sink; node !== source;) {
      const leg = previous.get(node)!;
      path.push(leg);
      node = leg.node;
    }
    const flow = Decimal.min(...path.map(({ edge }) => edge.amount));
    for (const { edge } of path) {
      edge.amount = edge.amount.minus(flow);
      const reverse = graph[edge.to]![edge.back]!;
      reverse.amount = reverse.amount.plus(flow);
    }
    total = total.plus(flow);
  }
}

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
  const dedicatedCoverageByCard = new Map<string, Decimal>();
  let excessDedicatedReserve = money(0);
  for (const item of planned) {
    const value = budgetValue(item.amount, item.currency);
    plannedByCard.set(item.cardId, (plannedByCard.get(item.cardId) ?? money("0")).plus(value));
    if (!item.alreadyConsumed) {
      const reserved = item.reserved ? budgetValue(item.reserved.amount, item.reserved.currency) : money(0);
      const covered = Decimal.min(value, reserved);
      plannedByCategory.set(item.bucketId, (plannedByCategory.get(item.bucketId) ?? money("0")).plus(value.minus(covered)));
      dedicatedCoverageByCard.set(item.cardId, (dedicatedCoverageByCard.get(item.cardId) ?? money(0)).plus(covered));
      excessDedicatedReserve = excessDedicatedReserve.plus(positive(reserved.minus(value)));
    }
  }

  let postedCardDebt = money("0");
  let extraCardReserve = excessDedicatedReserve;
  const contactBudgetPositions = overview.netWorth.contactBudgetByPerson;
  const eligibleCards: Parameters<typeof uniqueCardCoverage>[0] = [];
  for (const card of overview.accounts.filter((a) => a.type === "credit_card")) {
    const debt = positive(budgetValue(card.balance, card.currency));
    postedCardDebt = postedCardDebt.plus(debt);
    const paymentBucket = buckets.get(card.paymentBucketId ?? "");
    const reserved = paymentBucket ? legacyValue(paymentBucket) : money("0");
    // The reserve backs the debt/commitment, so only a genuine excess is an additional hold.
    const grossCommitment = debt.plus(plannedByCard.get(card.id) ?? 0).minus(dedicatedCoverageByCard.get(card.id) ?? 0);
    extraCardReserve = extraCardReserve.plus(positive(reserved.minus(grossCommitment)));
    let unrestricted = money("0");
    const linked: { key: string; amount: Decimal }[] = [];
    for (const claim of confirmed.filter((item) => item.cardId === card.id)) {
      const amount = positive(budgetValue(claim.amount, card.currency));
      const attributed = claim.contactCredit
        ? Decimal.min(amount, positive(budgetValue(claim.contactCredit.amount, card.currency)))
        : money("0");
      unrestricted = unrestricted.plus(amount.minus(attributed));
      if (claim.contactCredit && attributed.gt(0)) {
        linked.push({ key: `${claim.contactCredit.contactId}:${card.currency}`, amount: attributed });
      }
    }
    eligibleCards.push({ limit: Decimal.min(debt, positive(grossCommitment.minus(reserved))), unrestricted, linked });
  }
  const coveredContacts = new Set(eligibleCards.flatMap((card) =>
    card.limit.gt(0) ? card.linked.map((claim) => claim.key) : []));
  const contactLimits = new Map<string, Decimal>();
  for (const row of contactBudgetPositions ?? []) {
    const key = `${row.contactId}:${row.currency}`;
    if (coveredContacts.has(key) && money(row.grossPayable).gt(0) && money(row.grossCredit).gt(0)) {
      contactLimits.set(key, budgetValue(positive(money(row.grossCredit).minus(row.grossPayable)), row.currency));
    }
  }
  const externalCoverage = uniqueCardCoverage(eligibleCards, contactLimits);
  const futureInstallments = sum([...plannedByCard.values()]);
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
