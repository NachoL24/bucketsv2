import { describe, expect, it } from "vitest";
import { bucketBudgetBalance, envelopeGroups, isBudgetOverspent } from "./budget-balance";
import type { DashboardAssignment } from "@/server/services/dashboard-overview";

const extra = { id: "extra", currency: "ARS" as const, available: "-125000", isPaymentBucket: false };
const assignment = (estimatedBudgetArs: string, spendableArs: string | null): DashboardAssignment => ({
  status: "estimated", closeMonth: "2026-11", toAssignArs: "2000000", totalSpendableArs: "2500000",
  missingCoverageArs: "0", shortfallBeforeSpendingArs: "0",
  deductions: { protectedArs: "0", postedCardDebtArs: "0", confirmedCardCoverageArs: "0", plannedInstallmentsArs: "0", extraCardReserveArs: "0", contactPayablesArs: "0", contactOffsetReleaseArs: "0" },
  budgetBuckets: [{ id: extra.id, name: "Extras", nativeCurrency: extra.currency, nativeAvailable: extra.available, estimatedBudgetArs, spendableArs, releasableArs: spendableArs }],
});

describe("ordinary envelope display", () => {
  it("does not mark a fully funded native deficit in red", () => {
    const projected = assignment("0", "0");
    expect(bucketBudgetBalance(extra, projected)).toMatchObject({ amount: "0", currency: "ARS", projected: true, estimated: true });
    expect(isBudgetOverspent(extra, projected, ["extra"])).toBe(false);
  });
  it("preserves a real budget deficit and does not turn uncovered money into free cash", () => {
    expect(bucketBudgetBalance(extra, assignment("-50", "0")).amount).toBe("-50");
    expect(isBudgetOverspent(extra, assignment("-50", "0"), [])).toBe(true);
    expect(bucketBudgetBalance(extra, assignment("500", null)).amount).toBeNull();
    expect(bucketBudgetBalance(extra, assignment("500", "20")).amount).toBe("20");
  });
  it("groups protected envelopes only against a confirmed ordinary budget projection", () => {
    const reserve = { ...extra, id: "protected" };
    const payment = { ...extra, id: "payment", isPaymentBucket: true };
    const rows = [extra, reserve, payment];
    expect(envelopeGroups(rows, assignment("0", "0"))).toEqual([
      {label: "Reservas protegidas", rows:[reserve]},
      {label: "Presupuestos", rows:[extra]},
      {label: "Pagos de tarjetas", rows:[payment]},
    ]);
    expect(envelopeGroups(rows, undefined)).toEqual([
      {label:null,rows:[extra,reserve]},
      {label:"Pagos de tarjetas",rows:[payment]},
    ]);
  });
  it("leaves payment reserves, legacy and protected balances native", () => {
    expect(bucketBudgetBalance({ ...extra, isPaymentBucket: true }, assignment("0", "0")).amount).toBe(extra.available);
    expect(bucketBudgetBalance(extra, undefined)).toMatchObject({amount: extra.available, estimated: false});
    expect(bucketBudgetBalance({...extra, firm: "-250000"}, undefined).estimated).toBe(true);
    expect(bucketBudgetBalance({ ...extra, id: "protected" }, assignment("0", "0")).amount).toBe(extra.available);
  });
});
