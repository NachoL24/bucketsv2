import { describe, expect, it } from "vitest";
import { applyFixedBudgetAllocations } from "./fixed-budget-funding";
import { projectDashboardAssignment } from "./dashboard-overview";

const reserveAccountId = "00000000-0000-4000-8000-000000000001";
const reserveBucketId = "00000000-0000-4000-8000-000000000002";
const close = {
  month: "2026-11", formatVersion: 1,
  snapshot: {
    protectedAccountIds: [reserveAccountId],
    protectedBuckets: [{ bucketId: reserveBucketId, backingAccountId: reserveAccountId }],
    offsets: [],
  },
};
const account = (id: string, balance: string, currency: "ARS" | "USD", paymentBucketId: string | null = null) =>
  ({ id, name: id, balance, currency, type: paymentBucketId ? "credit_card" as const : "wallet" as const, paymentBucketId });
const bucket = (id: string, firm: string, payment = false) =>
  ({ id, name: id, currency: "ARS" as const, available: firm, firm, reserves: {}, monthlyTarget: null, goalTarget: null, isPaymentBucket: payment });
const overview = {
  accounts: [account("cash", "1000", "ARS"), account("usd", "3", "USD"),
    account(reserveAccountId, "500", "ARS"), account("credit", "100", "ARS", "visa")],
  buckets: [bucket(reserveBucketId, "500"), bucket("food", "300"), bucket("visa", "60", true)],
  fxRateUsdArs: "1000",
  netWorth: { assetsByCurrency: [], cardDebtByCurrency: [], legacyRecoveryByCurrency: [],
    contactCreditByCurrency: [{ currency: "ARS", amount: "90" }], contactDebtByCurrency: [{ currency: "ARS", amount: "20" }],
    netWorthByCurrency: [], netWorthArs: "0", netWorthUsd: "0" },
} satisfies Parameters<typeof projectDashboardAssignment>[0];
const inputs = {
  planned: [{ cardId: "credit", bucketId: "food", currency: "ARS" as const, amount: "50", alreadyConsumed: true }],
  confirmedCards: [{ cardId: "credit", amount: "60" }],
  contactOffsets: [],
};

describe("dashboard assignment projection", () => {
  it("uses current currency balances with confirmed protection and card coverage", () => {
    expect(projectDashboardAssignment(overview, close, inputs)).toMatchObject({
      status: "estimated", closeMonth: "2026-11", toAssignArs: "3590", totalSpendableArs: "3890",
      deductions: { protectedArs: "500", postedCardDebtArs: "100", confirmedCardCoverageArs: "60",
        plannedInstallmentsArs: "50", contactPayablesArs: "20", extraCardReserveArs: "0" },
    });
    expect(projectDashboardAssignment(overview, close, { ...inputs, confirmedCards: [] })).toMatchObject({
      toAssignArs: "3530",
    });
    expect(overview.accounts[1]).toMatchObject({ balance: "3", currency: "USD" });
  });

  it("exposes corrected envelope plan without changing the native ledger or funding twice", () => {
    const raw = { ...overview, buckets: [...overview.buckets, bucket("extras", "-125000")] };
    const corrected = applyFixedBudgetAllocations(raw, [
      { bucketId: "extras", amountArs: "75000" }, { bucketId: "extras", amountArs: "50000" },
    ]);
    expect(projectDashboardAssignment(corrected, close, inputs)).toMatchObject({
      status: "estimated", toAssignArs: "3590",
      budgetBuckets: expect.arrayContaining([expect.objectContaining({ id: "extras", name: "extras", nativeCurrency: "ARS",
        nativeAvailable: "-125000", estimatedBudgetArs: "0", releasableArs: "0", spendableArs: "0" })]),
    });
    expect(raw.buckets.at(-1)?.firm).toBe("-125000");
  });

  it("accepts a standalone protection recorded as null on a confirmed close", () => {
    const standalone = { ...close, snapshot: { protectedAccountIds: [], protectedBuckets: [{ bucketId: reserveBucketId, backingAccountId: null }] } };
    expect(projectDashboardAssignment(overview, standalone, inputs)).toMatchObject({
      status: "estimated", toAssignArs: "3590", deductions: { protectedArs: "500" },
    });
  });

  it("does not replace missing protection or quote with a numeric fallback", () => {
    const unavailable = { status: "protection_unavailable", closeMonth: close.month };
    expect(projectDashboardAssignment(overview, { ...close, snapshot: { offsets: [] } }, inputs)).toEqual(unavailable);
    expect(projectDashboardAssignment(overview, { ...close, formatVersion: 2 }, inputs)).toEqual(unavailable);
    expect(projectDashboardAssignment({ ...overview, accounts: overview.accounts.filter(({ id }) => id !== reserveAccountId) }, close, inputs)).toEqual(unavailable);
    expect(projectDashboardAssignment({ ...overview, fxRateUsdArs: null }, close, inputs)).toEqual({
      status: "missing_reference", closeMonth: close.month,
    });
  });
});
