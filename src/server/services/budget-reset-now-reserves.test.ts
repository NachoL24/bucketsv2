import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { keepInstallmentFunds } from "./budget-reset-now-reserves";
import { planBudgetResetNow, type EnvelopePosition } from "./budget-reset-now-plan";

const row: EnvelopePosition = { id: "desk", currency: "ARS", firm: "0", reserves: { USD: "260" }, isPaymentBucket: false };
describe("financial commitments at a reset from today", () => {
  it("keeps the planned installments covered and releases only free reserves", () => {
    const retained = keepInstallmentFunds([row], new Map([["desk", money("390050")]]), "ARS", money("1600"));
    expect(retained.get("desk")).toEqual({ USD: "243.7813" });
    expect(planBudgetResetNow([row], [row], new Set(), retained)).toEqual({
      offsets: [{ bucketId: "desk", currency: "USD", amount: "-16.2187" }],
      nativeCashOffsets: [{ bucketId: "desk", currency: "USD", amount: "-16.2187" }],
    });
  });

  it("keeps only the net funded amount, not the gross positive slice", () => {
    const mixed = { ...row, firm: "-32000" };
    const retained = keepInstallmentFunds([mixed], new Map([["desk", money("500000")]]), "ARS", money("1600"));
    expect(retained.get("desk")).toEqual({ USD: "240" });
  });

  it("fails closed instead of releasing USD without a reference", () => {
    expect(() => keepInstallmentFunds([row], new Map([["desk", money("900")]]), "ARS", null)).toThrow(/rate/);
  });
});
