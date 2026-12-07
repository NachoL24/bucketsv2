import { describe, expect, it } from "vitest";
import { summarizeSpendableBudget } from "./spendable-budget";
import { previewBudgetClose, type BudgetPlan, type Planned } from "./budget-close-preview";

const account = (id: string, balance: string, currency: "ARS" | "USD" = "ARS", paymentBucketId: string | null = null) =>
  ({ id, name: id, balance, currency, type: paymentBucketId ? "credit_card" as const : "wallet" as const, paymentBucketId });
const bucket = (id: string, firm: string, isPaymentBucket = false, currency: "ARS" | "USD" = "ARS") =>
  ({ id, name: id, currency, isPaymentBucket, firm, available: firm, reserves: {}, monthlyTarget: null, goalTarget: null });
type NetWorth = Parameters<typeof previewBudgetClose>[0]["netWorth"];
const netWorth: NetWorth = { assetsByCurrency: [], cardDebtByCurrency: [], legacyRecoveryByCurrency: [],
  contactDebtByCurrency: [], contactCreditByCurrency: [], netWorthByCurrency: [], netWorthArs: "0", netWorthUsd: "0" };
const base = { netWorth, fxRateUsdArs: "1700" };
const none = { protectedAccountIds: [], protectedBuckets: [] };
const options = { currency: "ARS" as const, timeZone: "America/Argentina/Buenos_Aires" };
const date = new Date("2026-12-04T03:00:00Z");
const plan: BudgetPlan = { currency: "ARS", month: "2026-12", envelopes: [{ bucketId: "food", remaining: "160000" }] };

describe("budget close preview", () => {
  it.each([["1700", "10000", "0"], ["1550", "0", "5000"], ["1650", "5000", "0"]])(
    "does not reprice the fixed envelopes at %s", (fxRateUsdArs, toAssignBefore, planCoverageGapBefore) => {
      const result = previewBudgetClose({ ...base, accounts: [account("arq", "100", "USD")],
        buckets: [bucket("food", "123", false, "USD")] }, [], none, { ...options, plan, scenarioRateArsPerUsd: fxRateUsdArs }, date);
      expect(result.reference.source).toBe("scenario");
      expect(result.close).toMatchObject({ toAssignBefore, planCoverageGapBefore,
        envelopes: [{ remainingBefore: "160000", openingBalance: "0",
          spendableBefore: planCoverageGapBefore === "0" ? "160000" : null }] });
      expect(result.reusablePlan).toEqual(plan);
    },
  );

  it("returns funded ordinary surplus to unassigned without changing the total, and does not carry a negative", () => {
    const r = previewBudgetClose({ ...base, accounts: [account("cash", "300000")],
      buckets: [bucket("food", "100000"), bucket("fun", "-20000")] }, [], none, options, date);
    expect(r.close).toMatchObject({ totalSpendableBefore: "300000", totalSpendableAfter: "300000",
      toAssignBefore: "200000", toAssignAfter: "300000", increaseInToAssign: "100000",
      envelopes: [{ planReleased: "100000", openingBalance: "0" }, { archivedNegative: "20000", openingBalance: "0" }] });
  });

  it.each([
    ["1000000", "0", "511266.6667"],
    ["1000000", "42300", "468966.6667"],
    ["957700", "0", "468966.6667"],
  ])("does not double-count a quota from planned through payment", (cash, posted, amount) => {
    const installments: Planned[] = [{ cardId: "mp", bucketId: "home", currency: "ARS", amount, alreadyConsumed: true }];
    const r = previewBudgetClose({ ...base, accounts: [account("cash", cash), account("mp", posted, "ARS", "mp-pay")],
      buckets: [bucket("mp-pay", "0", true), bucket("home", "0")] }, installments, none, options, date);
    expect(r.close).toMatchObject({ totalSpendableBefore: "488733.3333", totalSpendableAfter: "488733.3333" });
    expect(r.carried).toMatchObject({ plannedInstallments: amount, postedCardDebt: posted });
  });

  it("subtracts paired protection once and preserves an independent earmark", () => {
    const r = previewBudgetClose({ ...base, accounts: [account("cash", "300000"), account("investment", "100000")],
      buckets: [bucket("fund", "100000"), bucket("earmark", "20000")] }, [],
      { protectedAccountIds: ["investment"], protectedBuckets: [{ bucketId: "fund", backingAccountId: "investment" }, { bucketId: "earmark" }] },
      options, date);
    expect(r.carried.protected).toBe("120000");
    expect(r.close.totalSpendableAfter).toBe("280000");
    expect(r.close.envelopes).toEqual([]);
  });

  it("withholds totals when FX is missing and preserves known fixed amounts", () => {
    const r = previewBudgetClose({ ...base, fxRateUsdArs: null, accounts: [account("arq", "100", "USD")],
      buckets: [bucket("food", "123")] }, [], none, { ...options, plan }, date);
    expect(r.valuationIncomplete).toBe(true);
    expect(r.close).toMatchObject({ totalSpendableBefore: null, toAssignAfter: null,
      envelopes: [{ remainingBefore: "160000", spendableBefore: null }] });
  });

  it("converts in the other direction for USD budgets and respects the local month boundary", () => {
    const r = previewBudgetClose({ ...base, accounts: [account("cash", "170000")], buckets: [] }, [], none,
      { ...options, currency: "USD" }, new Date("2026-12-01T02:59:59.999Z"));
    expect(r).toMatchObject({ currentMonth: "2026-11", nextMonth: "2026-12", currency: "USD",
      close: { totalSpendableAfter: "100" } });
    expect(() => previewBudgetClose({ ...base, accounts: [], buckets: [] }, [], none,
      { ...options, plan }, new Date("2026-12-01T02:59:59.999Z"))).toThrow("current local month");
  });

  it("uses the current net contact positions in the close preview", () => {
    const contactBudgetByPerson = [
      { contactId: "a", name: "Person A", currency: "ARS" as const, grossPayable: "40", grossCredit: "70",
        nettableCredit: "70", excludedCardCredit: "0", netPayable: "0" },
      { contactId: "b", name: "Person B", currency: "ARS" as const, grossPayable: "90", grossCredit: "25",
        nettableCredit: "25", excludedCardCredit: "0", netPayable: "65" },
    ];
    const snapshot = { ...base, accounts: [account("cash", "100")], buckets: [],
      netWorth: { ...netWorth, contactBudgetByPerson } };
    const close = previewBudgetClose(snapshot, [], none, options, date);
    expect(close).toMatchObject({ close: { toAssignAfter: "35" },
      carried: { contactPayables: "65", contactOffsetRelease: "0" }, contactBudgetPositions: contactBudgetByPerson });
    expect(close.close.toAssignAfter).toBe(summarizeSpendableBudget(snapshot, [], none).toAssignArs);
  });

  it("rejects envelope IDs absent from the authenticated snapshot", () => {
    expect(() => previewBudgetClose({ ...base, accounts: [], buckets: [] }, [], none,
      { ...options, plan }, date)).toThrow("unknown, protected or payment envelope");
  });
});

it.each([["0", "420000", "0"], ["200000", "590000", "170000"]])(
  "matches current ARS spendable after applying eligible coverage %s without netting gross debt",
  (amount, available, applied) => {
    const snapshot = { ...base, accounts: [account("cash", "600000"), account("usd", "100", "USD"),
      account("visa", "350000", "ARS", "payment"), account("protected", "40000")],
    buckets: [bucket("food", "50000"), bucket("payment", "180000", true)] };
    const protection = { ...none, protectedAccountIds: ["protected"] };
    const coverage = [{ cardId: "visa", amount }];
    const close = previewBudgetClose(snapshot, [], protection, options, date, coverage);
    const current = summarizeSpendableBudget(snapshot, [], protection, coverage);
    expect(close.close).toMatchObject({ totalSpendableAfter: available, toAssignBefore: current.toAssignArs,
      plannedAssignmentsCleared: "50000" });
    expect(close.close.totalSpendableAfter).toBe(current.totalSpendableArs);
    expect(close.carried).toMatchObject({ postedCardDebt: "350000", confirmedCardCoverage: applied });
  },
);
