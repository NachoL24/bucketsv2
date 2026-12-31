import { describe, expect, it } from "vitest";

import { previewFixedBudgetAdjustment, previewFixedBudgetFunding } from "./fixed-budget-funding-preview";

type Snapshot = Parameters<typeof previewFixedBudgetFunding>[0];
const account = (id: string, balance: string, currency: "ARS" | "USD" = "ARS", paymentBucketId: string | null = null) =>
  ({ id, name: id, balance, currency, type: paymentBucketId ? "credit_card" as const : "wallet" as const, paymentBucketId });
const bucket = (id: string, firm: string, currency: "ARS" | "USD" = "ARS", isPaymentBucket = false) =>
  ({ id, name: id, currency, isPaymentBucket, firm, available: firm, reserves: {}, monthlyTarget: null, goalTarget: null });
const base: Snapshot = {
  accounts: [account("wallet", "2000", "USD"), account("bank", "0"), account("visa", "10000", "ARS", "pay")],
  buckets: [bucket("emergency", "1000", "USD"), bucket("trip", "0"), bucket("groceries", "-30000"), bucket("pay", "10000", "ARS", true)],
  fxRateUsdArs: "1745",
  netWorth: { assetsByCurrency: [], cardDebtByCurrency: [], legacyRecoveryByCurrency: [],
    contactDebtByCurrency: [], contactCreditByCurrency: [], netWorthByCurrency: [], netWorthArs: "0", netWorthUsd: "0" },
};
const protection = { protectedAccountIds: [], protectedBuckets: [{ bucketId: "emergency" }] };
const planned = [{ cardId: "visa", bucketId: "other", currency: "ARS" as const, amount: "20000", alreadyConsumed: false }];

describe("fixed budget funding preview", () => {
  it("funds in ARS from pooled spending room even without any ARS cash, excluding emergency savings and debt", () => {
    const snap = structuredClone(base);
    expect(previewFixedBudgetFunding(snap, [{ bucketId: "trip", amountArs: "250000" }], planned, protection))
      .toMatchObject({ canApply: true, toAssignBeforeArs: "1715000", toAssignAfterArs: "1465000",
        buckets: [{ bucketId: "trip", clearsOverageArs: "0", plannedAfterArs: "250000", spendableAfterArs: "250000" }] });
    expect(snap).toEqual(base);
  });

  it("shows the difference between clearing an overage and making new funds available", () => {
    expect(previewFixedBudgetFunding(base, [{ bucketId: "groceries", amountArs: "50000" }], planned, protection))
      .toMatchObject({ canApply: true, toAssignBeforeArs: "1715000", toAssignAfterArs: "1695000",
        buckets: [{ clearsOverageArs: "30000", plannedAfterArs: "20000", spendableAfterArs: "20000" }] });
  });

  it("rejects a shortfall without repricing the planned amount down", () => {
    expect(previewFixedBudgetFunding(base, [{ bucketId: "trip", amountArs: "1800000" }], planned, protection))
      .toMatchObject({ canApply: false, toAssignAfterArs: "0", missingCoverageArs: "85000",
        buckets: [{ plannedAfterArs: "1800000", spendableAfterArs: null }] });
    expect(previewFixedBudgetFunding({ ...base, fxRateUsdArs: null }, [{ bucketId: "trip", amountArs: "250000" }], planned, protection))
      .toMatchObject({ canApply: false, toAssignAfterArs: null });
  });

  it("keeps the ARS assignment fixed even for an ordinary USD envelope", () => {
    const snapshot = { ...base, buckets: [...base.buckets, bucket("subscriptions", "0", "USD")] };
    const allocation = [{ bucketId: "subscriptions", amountArs: "250000" }];
    for (const fxRateUsdArs of ["1745", "2000"]) {
      const result = previewFixedBudgetFunding({ ...snapshot, fxRateUsdArs }, allocation, planned, protection);
      expect(result).toMatchObject({ canApply: true, buckets: [{ plannedAfterArs: "250000", spendableAfterArs: "250000" }] });
    }
    expect(snapshot.buckets.at(-1)?.firm).toBe("0");
  });

  it("returns or reassigns only covered operating funds, leaving native balances unchanged", () => {
    const snapshot = { ...base, buckets: [...base.buckets, bucket("source", "100000"), bucket("target", "0", "USD")] };
    const before = structuredClone(snapshot);
    const release = [{ bucketId: "source", amountArs: "-40000" }];
    expect(() => previewFixedBudgetFunding(snapshot, release, planned, protection)).toThrow("monto positivo");
    expect(previewFixedBudgetAdjustment(snapshot, release, true, planned, protection)).toMatchObject({
      canApply: true, toAssignBeforeArs: "1615000", toAssignAfterArs: "1655000",
      buckets: [{ plannedAfterArs: "60000", spendableAfterArs: "60000" }],
    });
    expect(previewFixedBudgetAdjustment(snapshot, [...release, { bucketId: "target", amountArs: "40000" }], true, planned, protection)).toMatchObject({
      canApply: true, toAssignBeforeArs: "1615000", toAssignAfterArs: "1615000",
      buckets: [{ plannedAfterArs: "60000" }, { plannedAfterArs: "40000" }],
    });
    expect(() => previewFixedBudgetAdjustment(snapshot, [{ bucketId: "source", amountArs: "-100001" }], true, planned, protection)).toThrow("más del presupuesto");
    const installment = { cardId: "visa", bucketId: "source", currency: "ARS" as const, amount: "80000", alreadyConsumed: false };
    expect(() => previewFixedBudgetAdjustment(snapshot, release, true, [...planned, installment], protection)).toThrow("más del presupuesto");
    expect(() => previewFixedBudgetAdjustment(snapshot, [{ bucketId: "emergency", amountArs: "-1" }], true, planned, protection)).toThrow("sobre de gastos");
    expect(() => previewFixedBudgetAdjustment(snapshot, [...release, { bucketId: "emergency", amountArs: "40000" }], true, planned, protection)).toThrow("sobre de gastos");
    expect(snapshot).toEqual(before);
  });

  it("can release a plan in installments when currency changes leave it underfunded", () => {
    const snapshot = { ...base, buckets: [...base.buckets, bucket("source", "1800000")] };
    const result = previewFixedBudgetAdjustment(snapshot, [{ bucketId: "source", amountArs: "-50000" }], true, planned, protection);
    expect(result).toMatchObject({ canApply: true, missingCoverageArs: "35000", toAssignAfterArs: "0" });
    expect(result.buckets[0]).toMatchObject({ plannedAfterArs: "1750000", spendableAfterArs: null });
  });

  it("does not propose fixed assignments to debt/savings or invalid targets and rejects a duplicate", () => {
    for (const bucketId of ["not-mine", "emergency", "pay"]) {
      expect(() => previewFixedBudgetFunding(base, [{ bucketId, amountArs: "1" }], [], protection)).toThrow("sobre de gastos");
    }
    const line = { bucketId: "trip", amountArs: "1" };
    expect(() => previewFixedBudgetFunding(base, [line, line], [], protection)).toThrow("repetido");
    expect(() => previewFixedBudgetFunding(base, [{ ...line, amountArs: "0.00001" }], [], protection)).toThrow("monto positivo");
  });
});
