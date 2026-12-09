import { describe, expect, it } from "vitest";
import { summarizeSpendableBudget } from "./spendable-budget";

const account = (id: string, balance: string, currency: "ARS" | "USD" = "ARS", paymentBucketId: string | null = null) =>
  ({ id, name: id, balance, currency, type: paymentBucketId ? "credit_card" as const : "wallet" as const, paymentBucketId });
const bucket = (id: string, firm: string, isPaymentBucket = false, currency: "ARS" | "USD" = "ARS", reserves: Record<string, string> = {}) =>
  ({ id, name: id, currency, isPaymentBucket, firm, available: firm, reserves, monthlyTarget: null, goalTarget: null });
type NetWorth = Parameters<typeof summarizeSpendableBudget>[0]["netWorth"];
const netWorth: NetWorth = { assetsByCurrency: [], cardDebtByCurrency: [], legacyRecoveryByCurrency: [],
  contactDebtByCurrency: [], contactCreditByCurrency: [], netWorthByCurrency: [], netWorthArs: "0", netWorthUsd: "0" };
const base = { netWorth, fxRateUsdArs: "1700" };
const none = { protectedAccountIds: [], protectedBuckets: [] };

describe("spendable budget read model", () => {
  it("estimates USD and values cross-currency envelope reserves in ARS and leaves unassigned separate", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("usd", "500", "USD")],
      buckets: [bucket("food", "-40000", false, "ARS", { USD: "200" }), bucket("fun", "10", false, "USD", { ARS: "17000" })],
    }, [], none);
    expect(result).toMatchObject({ totalSpendableArs: "850000", toAssignArs: "516000", missingCoverageArs: "0",
      buckets: [{ id: "food", spendableArs: "300000" }, { id: "fun", spendableArs: "34000", nativeCurrency: "USD" }],
      estimate: { referenceArsPerUsd: "1700", referenceSource: "user_entered", referenceAsOf: null },
    });
  });

  it("replays salary in USD, a peso Visa purchase, actual exchange, and card payment", () => {
    const stages = [
      { pesos: "0", dollars: "500", debt: "0", food: "300000", free: "850000", unassigned: "550000" },
      { pesos: "0", dollars: "500", debt: "120000", food: "180000", free: "730000", unassigned: "550000" },
      { pesos: "169000", dollars: "400", debt: "120000", food: "180000", free: "729000", unassigned: "549000" },
      { pesos: "49000", dollars: "400", debt: "0", food: "180000", free: "729000", unassigned: "549000" },
    ];
    for (const step of stages) {
      expect(summarizeSpendableBudget({
        ...base,
        accounts: [account("pesos", step.pesos), account("arq", step.dollars, "USD"), account("visa", step.debt, "ARS", "visa-pay")],
        buckets: [bucket("food", step.food), bucket("visa-pay", step.debt, true)],
      }, [], none)).toMatchObject({
        totalSpendableArs: step.free, toAssignArs: step.unassigned,
        buckets: [{ id: "food", spendableArs: step.food }],
      });
    }
  });

  it.each([
    { cash: "500000", posted: "0", future: "300000" },
    { cash: "500000", posted: "100000", future: "200000" },
    { cash: "400000", posted: "0", future: "200000" },
  ])("counts a card installment once at cash $cash posted $posted future $future", ({ cash, posted, future }) => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("cash", cash), account("visa", posted, "ARS", "visa-pay")],
      buckets: [bucket("visa-pay", String(Number(posted) + Number(future)), true)],
    }, [{ cardId: "visa", bucketId: "category", currency: "ARS", amount: future, alreadyConsumed: true }], none);
    expect(result).toMatchObject({ totalSpendableArs: "200000", toAssignArs: "200000",
      deductions: { postedCardDebtArs: posted, plannedInstallmentsArs: future, extraCardReserveArs: "0" } });
  });

  it("removes ordinary planned installments from category spending room without subtracting funding twice", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("cash", "500000")], buckets: [bucket("desk", "350000")],
    }, [{ cardId: "visa", bucketId: "desk", currency: "ARS", amount: "300000", alreadyConsumed: false }], none);
    expect(result).toMatchObject({ totalSpendableArs: "200000", toAssignArs: "150000",
      buckets: [{ id: "desk", spendableArs: "50000" }] });
  });

  it("does not double count dedicated reserves against ordinary envelopes or payment coverage", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("cash", "1000"), account("visa", "100", "ARS", "visa-pay")],
      buckets: [bucket("desk", "50"), bucket("visa-pay", "150", true)],
    }, [{ cardId: "visa", bucketId: "desk", currency: "ARS", amount: "200", alreadyConsumed: false,
      reserved: { currency: "ARS", amount: "200" } }], none);
    expect(result).toMatchObject({
      totalSpendableArs: "650", toAssignArs: "600",
      deductions: { postedCardDebtArs: "100", plannedInstallmentsArs: "200", extraCardReserveArs: "50" },
      buckets: [{ id: "desk", spendableArs: "50" }],
    });
  });

  it("deduplicates paired protection and still allows separate protection from a mixed-use wallet", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("fima", "4600000"), account("investment", "4400", "USD"), account("wallet", "1000", "USD")],
      buckets: [bucket("savings", "4600000"), bucket("equity", "4400", false, "USD"), bucket("earmark", "700", false, "USD"), bucket("food", "170000")],
    }, [], { protectedAccountIds: ["fima", "investment"], protectedBuckets: [
      { bucketId: "savings", backingAccountId: "fima" }, { bucketId: "equity", backingAccountId: "investment" }, { bucketId: "earmark" },
    ] });
    expect(result).toMatchObject({ totalSpendableArs: "510000", toAssignArs: "340000",
      buckets: [{ id: "food", spendableArs: "170000" }] });
  });

  it("exposes an overall allocation gap without inventing bucket priority", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("cash", "300000")], buckets: [bucket("foo", "200000"), bucket("bar", "150000"), bucket("deficit", "-80")],
    }, [], none);
    expect(result).toMatchObject({ totalSpendableArs: "300000", toAssignArs: "0", missingCoverageArs: "50000",
      buckets: [{ estimatedBudgetArs: "200000", spendableArs: null }, { spendableArs: null }, { spendableArs: "0" }] });
  });

  it("withholds estimates when a required FX rate is absent", () => {
    expect(summarizeSpendableBudget({ ...base, fxRateUsdArs: null, accounts: [account("usd", "1", "USD")], buckets: [] }, [], none))
      .toMatchObject({ totalSpendableArs: null, toAssignArs: null, missingCoverageArs: null });
  });

  it("holds actual outstanding contact payables but does not count expected receipts as cash", () => {
    const result = summarizeSpendableBudget({
      ...base, accounts: [account("cash", "400000")], buckets: [],
      netWorth: { ...netWorth, contactCreditByCurrency: [{ currency: "ARS", amount: "40000" }],
        contactDebtByCurrency: [{ currency: "ARS", amount: "30000" }] },
    }, [], none);
    expect(result).toMatchObject({ totalSpendableArs: "370000", deductions: { contactPayablesArs: "30000" } });
  });
});

it("reserves only each person's residual native-currency payable and never adds unused credit to cash", () => {
  const position = (contactId: string, currency: "ARS" | "USD", grossPayable: string, grossCredit: string, netPayable: string) =>
    ({ contactId, name: contactId, currency, grossPayable, grossCredit, netPayable, nettableCredit: grossCredit, excludedCardCredit: "0" });
  const contactBudgetByPerson = [
    position("same", "ARS", "80", "100", "0"),
    position("same", "USD", "5", "0", "5"),
    position("other", "ARS", "50", "20", "30"),
  ];
  const saved = { contactId: "other", currency: "ARS" as const, requested: "20", selectedPayables: "50",
    payableBefore: "50", released: "20", payableAfter: "30", creditAfter: "0" };
  const result = summarizeSpendableBudget({
    ...base, accounts: [account("cash", "400000")], buckets: [],
    netWorth: { ...netWorth, contactBudgetByPerson, contactDebtByCurrency: [{ currency: "ARS", amount: "130" }],
      legacyRecoveryByCurrency: [{ currency: "ARS", amount: "100000" }] },
  }, [], none, [], saved);
  expect(result).toMatchObject({ totalSpendableArs: "391470", toAssignArs: "391470",
    deductions: { contactPayablesArs: "8530", contactOffsetReleaseArs: "0" }, contactBudgetPositions: contactBudgetByPerson });
});

it("treats an explicitly empty person breakdown as complete, not as an aggregate fallback", () => {
  const result = summarizeSpendableBudget({
    ...base, accounts: [account("cash", "100")], buckets: [],
    netWorth: { ...netWorth, contactBudgetByPerson: [], contactDebtByCurrency: [{ currency: "ARS", amount: "30" }] },
  }, [], none);
  expect(result).toMatchObject({ toAssignArs: "100", deductions: { contactPayablesArs: "0" }, contactBudgetPositions: [] });
});

describe("single Para asignar with matched card coverage", () => {
  const covered = [{ cardId: "visa", amount: "100000" }];
  const calculate = (cash: string, posted: string, alreadyReserved = "0", confirmation = covered) =>
    summarizeSpendableBudget({
      ...base, accounts: [account("cash", cash), account("visa", posted, "ARS", "payment")],
      buckets: [bucket("payment", alreadyReserved, true)],
    }, [], none, confirmation);

  it("does not treat a recovery as cash once the card is paid", () => {
    expect(calculate("500000", "100000")).toMatchObject({
      toAssignArs: "500000", deductions: { postedCardDebtArs: "100000", confirmedCardCoverageArs: "100000" },
    });
    expect(calculate("400000", "0").toAssignArs).toBe("400000");
    expect(calculate("500000", "0", "0", []).toAssignArs).toBe("500000");
  });
  it("reserves what is not covered and keeps configured allocations intact", () => {
    expect(calculate("500000", "100000", "0", [{ cardId: "visa", amount: "70000" }]).toAssignArs).toBe("470000");
    expect(calculate("500000", "100000", "60000")).toMatchObject({
      toAssignArs: "440000", deductions: { postedCardDebtArs: "100000", confirmedCardCoverageArs: "40000" },
    });
    expect(calculate("500000", "100000", "0", [{ cardId: "other", amount: "100000" }]).toAssignArs).toBe("400000");
  });
});

describe("same-person card coverage and contact reserve cannot reuse a claim", () => {
  const position = (contactId: string, currency: "ARS" | "USD", grossPayable: string, grossCredit: string, netPayable: string) =>
    ({ contactId, name: contactId, currency, grossPayable, grossCredit, netPayable,
      nettableCredit: grossCredit, excludedCardCredit: "0" });
  const coverage = (cardId: string, contactId: string, amount: string) =>
    ({ cardId, amount, contactCredit: { contactId, amount } });

  it("only uses the credit left after netting to cover an otherwise unpaid card", () => {
    const snapshot = { ...base, accounts: [
      account("cash", "500"), account("visa", "100", "ARS", "pay"),
    ], buckets: [], netWorth: { ...netWorth, contactBudgetByPerson: [
      position("roommate", "ARS", "60", "100", "0"), position("other", "ARS", "10", "0", "10"),
    ] } };
    expect(summarizeSpendableBudget(snapshot, [], none, [coverage("visa", "roommate", "100")])).toMatchObject({
      toAssignArs: "430", deductions: { contactPayablesArs: "10", postedCardDebtArs: "100", confirmedCardCoverageArs: "40" },
    });
    expect(summarizeSpendableBudget(snapshot, [], none)).toMatchObject({
      toAssignArs: "390", deductions: { contactPayablesArs: "10", confirmedCardCoverageArs: "0" },
    });
  });

  it("leaves a reimbursed phone separate from another person's debt and currency", () => {
    const snapshot = { ...base, accounts: [
      account("cash", "500"), account("visa", "100", "ARS", "pay"),
    ], buckets: [], netWorth: { ...netWorth, contactBudgetByPerson: [
      position("roommate", "ARS", "60", "100", "0"), position("father", "ARS", "0", "100", "0"),
      position("father", "USD", "200", "200", "0"),
    ] } };
    expect(summarizeSpendableBudget(snapshot, [], none, [coverage("visa", "father", "100")])).toMatchObject({
      toAssignArs: "500", deductions: { contactPayablesArs: "0", confirmedCardCoverageArs: "100" },
    });
  });

  it("moves eligible linked funding between cards rather than wasting debt capacity", () => {
    const snapshot = { ...base, accounts: [
      account("cash", "500"), account("a", "50", "ARS", "pay-a"), account("b", "50", "ARS", "pay-b"),
    ], buckets: [], netWorth: { ...netWorth, contactBudgetByPerson: [
      position("shared", "ARS", "50", "100", "0"), position("only-a", "ARS", "10", "60", "0"),
    ] } };
    expect(summarizeSpendableBudget(snapshot, [], none, [
      coverage("a", "shared", "50"), coverage("b", "shared", "50"), coverage("a", "only-a", "50"),
    ])).toMatchObject({ toAssignArs: "500", deductions: { confirmedCardCoverageArs: "100" } });
  });
});

describe("POC: fixed budget funding with native savings protection", () => {
  const protection = {
    protectedAccountIds: ["savings-ars"],
    protectedBuckets: [{ bucketId: "emergency-usd" }],
  };
  // Fixtures simulate each persisted state; they do not implement the new write path.
  const calculate = (
    rate: string,
    { wallet = "2000", bank = "0", travel = "250000", debt = "0", travelUsd = "0" } = {},
  ) => summarizeSpendableBudget({
    ...base, fxRateUsdArs: rate,
    accounts: [
      account("savings-ars", "300000"), account("wallet", wallet, "USD"),
      account("bank", bank), account("visa", debt, "ARS", "visa-pay"),
    ],
    buckets: [
      bucket("emergency-usd", "1000", false, "USD"),
      bucket("travel", travel, false, "ARS", { USD: travelUsd }),
      bucket("visa-pay", debt, true),
    ],
  }, [], protection);

  it("keeps the ordinary allocation in ARS while both parts of the emergency fund stay protected", () => {
    expect(calculate("1745", { travel: "0" }).toAssignArs).toBe("1745000");
    expect(calculate("1745")).toMatchObject({
      toAssignArs: "1495000", deductions: { protectedArs: "2045000" },
      buckets: [{ id: "travel", estimatedBudgetArs: "250000", spendableArs: "250000" }],
    });
    expect(calculate("1700")).toMatchObject({
      toAssignArs: "1450000", deductions: { protectedArs: "2000000" },
      buckets: [{ id: "travel", estimatedBudgetArs: "250000", spendableArs: "250000" }],
    });
  });

  it("shows why a native USD backing slice is not the same as a fixed ARS allocation", () => {
    const original = calculate("1745", { travel: "0", travelUsd: "143.2665" });
    const repriced = calculate("1700", { travel: "0", travelUsd: "143.2665" });
    expect(original.buckets[0].estimatedBudgetArs).toBe("250000.0425");
    expect(repriced.buckets[0].estimatedBudgetArs).toBe("243553.05");
  });

  it("does not charge the assigned money again on a card purchase, exchange, or payoff", () => {
    for (const step of [
      { travel: "0", debt: "250000" },
      { travel: "0", debt: "250000", wallet: "1850", bank: "255000" },
      { travel: "0", debt: "0", wallet: "1850", bank: "5000" },
    ]) {
      expect(calculate("1700", step)).toMatchObject({
        toAssignArs: "1450000", deductions: { protectedArs: "2000000", postedCardDebtArs: step.debt },
        buckets: [{ id: "travel", spendableArs: "0" }],
      });
    }
  });

  it("reports inadequate backing after an FX drop without changing the planned amount", () => {
    expect(calculate("1745", { wallet: "1150" }).toAssignArs).toBe("11750");
    expect(calculate("1600", { wallet: "1150" })).toMatchObject({
      toAssignArs: "0", missingCoverageArs: "10000",
      buckets: [{ id: "travel", estimatedBudgetArs: "250000", spendableArs: null }],
    });
  });
});
