import { describe, expect, it } from "vitest";
import { reconcileNoncashAmounts } from "./noncash-reconciliation";
import { bucketSliceEffects, type MovementLeg } from "./balances";
import { bucketHistory } from "./bucket-history";
import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";

describe("noncash reconciliation", () => {
  it("separates last month's collection and agency credit growth from own spend", () => {
    expect(reconcileNoncashAmounts("10000", "4400", {
      priorPeriodReceipt: "300", creditOpening: "1600.55", creditClosing: "2300.80",
    })).toMatchObject({
      cashPaid: "10000", bankNetOut: "5600", priorPeriodReceipt: "300",
      currentPeriodReceipt: "4100", creditChange: "700.25", personalCost: "5199.75", bucketDelta: "4800.25",
    });
  });

  it("recognizes more expense if old agency credit was consumed", () => {
    expect(reconcileNoncashAmounts("100", "20", {
      priorPeriodReceipt: "0", creditOpening: "100", creditClosing: "50",
    })).toMatchObject({ personalCost: "130", bucketDelta: "-30", bankNetOut: "80" });
  });

  it("rejects a disproportionate receipt split or negative own cost", () => {
    const credit = { creditOpening: "0", creditClosing: "1000" };
    expect(() => reconcileNoncashAmounts("100", "20", { ...credit, priorPeriodReceipt: "21" })).toThrow();
    expect(() => reconcileNoncashAmounts("100", "20", { ...credit, priorPeriodReceipt: "0" })).toThrow();
  });

  it("reduces spending without changing monthly allocation", () => {
    const base = { bucketId: "rent", occurredAt: "2025-05-03T17:00:00Z", amountTo: null };
    const result = bucketHistory([], [
      { ...base, amountFrom: "10000", type: "expense", bucketDelta: "-10000" },
      { ...base, amountFrom: null, type: "adjustment", source: NONCASH_RECONCILIATION, bucketDelta: "4800.25" },
    ], "rent", "ARS");
    expect(result).toMatchObject([{ allocated: "0", spent: "5199.75", available: "-10000", noncashExpenseAdjustment: "-4800.25" }]);
    const noncash: MovementLeg = {
      ...base, type: "adjustment", source: NONCASH_RECONCILIATION, bucketDelta: "4800.25",
      bucketFromId: null, bucketToId: null, accountFromId: null, accountToId: null, amountFrom: null,
      currencyTo: null, reserveDelta: null, reserveCurrency: null, fxRate: null, bucketCurrency: "ARS",
    };
    expect(bucketSliceEffects([noncash], "rent", "ARS").firm.toFixed()).toBe("0");
  });
});
