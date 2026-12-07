import { describe, expect, it } from "vitest";
import { projectBudgetReimbursements } from "./budget-reimbursement-projection";
import { summarizeSpendableBudget } from "./spendable-budget";

type Snapshot = Parameters<typeof summarizeSpendableBudget>[0];
const netWorth: Snapshot["netWorth"] = { assetsByCurrency: [], cardDebtByCurrency: [], legacyRecoveryByCurrency: [],
  contactDebtByCurrency: [], contactCreditByCurrency: [], netWorthByCurrency: [], netWorthArs: "0", netWorthUsd: "0" };
const current = (balance: string, debt: string, firm: string, fxRateUsdArs: string | null = "1700") => summarizeSpendableBudget({
  netWorth, fxRateUsdArs,
  accounts: [
    { id: "cash", name: "Cash", balance, currency: "ARS", type: "bank", paymentBucketId: null },
    { id: "card", name: "Card", balance: debt, currency: "ARS", type: "credit_card", paymentBucketId: "payment" },
  ],
  buckets: [{ id: "food", name: "Food", currency: "ARS", isPaymentBucket: false, firm, available: firm,
    reserves: {}, monthlyTarget: null, goalTarget: null }],
}, [], { protectedAccountIds: [], protectedBuckets: [] });
const receipt = (amount: string, receivedBy = "2027-01-08", currency: "ARS" | "USD" = "ARS") =>
  ({ recoveryId: "open", amount, receivedBy, currency });

describe("confirmed receipt projection", () => {
  it("keeps cash today unchanged and only projects receipts confirmed by the horizon", () => {
    const baseline = current("500000", "250000", "100000");
    const result = projectBudgetReimbursements(baseline, [
      receipt("250000"), { ...receipt("25000", "2027-01-09"), recoveryId: "late" },
    ], "2027-01-08");
    expect(result.today).toMatchObject({ toAssignArs: "150000", totalSpendableArs: "250000" });
    expect(result.projection).toMatchObject({ confirmedReceiptsArs: "250000", toAssignArs: "400000", totalSpendableArs: "500000" });
    expect(result.excludedAfterHorizon).toHaveLength(1);
  });

  it("fills real shortfall and the existing plan before making cash unassigned", () => {
    const baseline = current("100", "200", "40");
    const result = projectBudgetReimbursements(baseline, [receipt("120")], "2027-01-08");
    expect(result.today).toMatchObject({ obligationShortfallArs: "100", planCoverageGapArs: "40" });
    expect(result.projection).toMatchObject({ totalSpendableArs: "20", toAssignArs: "0", planCoverageGapArs: "20", obligationShortfallArs: "0" });
  });


  it("applies the additional contact reserve before computing the existing plan gap", () => {
    const baseline = current("100", "200", "40");
    const result = projectBudgetReimbursements(baseline, [receipt("120")], "2027-01-08", [{
      contactId: "a", name: "A", currency: "ARS", grossPayable: "15", grossCredit: "0",
      nettableCredit: "0", excludedCardCredit: "0", netPayable: "15",
    }]);
    expect(result.today).toMatchObject({ obligationShortfallArs: "100", planCoverageGapArs: "40" });
    expect(result.projection).toMatchObject({ additionalContactReserveArs: "15", totalSpendableArs: "5",
      toAssignArs: "0", planCoverageGapArs: "35", obligationShortfallArs: "0" });
  });

  it("uses the stored reference for confirmed USD amounts and does not value them without FX", () => {
    const usd = [receipt("100", "2027-01-08", "USD")];
    const good = projectBudgetReimbursements(current("100", "0", "0"), usd, "2027-01-08");
    expect(good.projection.toAssignArs).toBe("170100");
    const noFx = projectBudgetReimbursements(current("100", "0", "0", null), usd, "2027-01-08");
    expect(noFx.today.toAssignArs).toBe("100");
    expect(noFx.projection.toAssignArs).toBeNull();
  });
});
