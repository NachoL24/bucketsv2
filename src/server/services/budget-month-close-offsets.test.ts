import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { planBudgetMonthCloseOffsets } from "./budget-month-close-offsets";
import { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";

type Envelope = Parameters<typeof projectHistoricalEnvelopeOpening>[0][number];
const row = (override: Partial<Envelope> = {}): Envelope => ({
  id: "super", name: "Súper", currency: "ARS", paymentEnvelope: false,
  closingLedger: { firm: "100000", reserves: { USD: "-12" } },
  followingMonthAllocations: { firm: "20000", reserves: {} },
  followingMonthWithAllocations: { firm: "13000", reserves: { USD: "-4" } },
  carryRiskPaymentEnvelopeIds: [],
  ...override,
});
const plan = (rows: Envelope[], protectedIds: string[] = []) =>
  planBudgetMonthCloseOffsets(projectHistoricalEnvelopeOpening(rows, protectedIds));

describe("plan budget month-close offsets", () => {
  it("zeros only the carried slices, preserving already-recorded new-month activity", () => {
    const ordinary = row();
    const result = plan([ordinary, row({ id: "emergency" }), row({ id: "visa", paymentEnvelope: true })], ["emergency"]);
    expect(result).toEqual({
      blockers: [],
      offsets: [
        { bucketId: "super", currency: "ARS", amount: "-100000" },
        { bucketId: "super", currency: "USD", amount: "12" },
      ],
    });
    const beforeCredit = money(ordinary.closingLedger.firm).plus(ordinary.followingMonthWithAllocations.firm);
    expect(beforeCredit.plus(result.offsets[0].amount).toFixed()).toBe("13000");
  });

  it("depends neither on an exchange rate nor on envelope order", () => {
    const rows = [row({ id: "z" }), row({ id: "a", currency: "USD", closingLedger: { firm: "0", reserves: { ARS: "-0.0001" } } })];
    expect(plan(rows)).toEqual(plan([...rows].reverse()));
    expect(plan(rows).offsets[0]).toEqual({ bucketId: "a", currency: "ARS", amount: "0.0001" });
  });

  it("refuses a partial reset if a card reserve or deficit compensation needs reconciliation", () => {
    const value = plan([
      row({ carryRiskPaymentEnvelopeIds: ["visa"] }),
      row({ id: "visa", paymentEnvelope: true }),
      row({ id: "salud", closingLedger: { firm: "-80", reserves: {} } }),
    ]);
    expect(value.offsets).toEqual([]);
    expect(value.blockers).toEqual([
      { bucketId: "salud", reason: "prior_deficit_funding" },
      { bucketId: "super", reason: "card_coverage" },
      { bucketId: "visa", reason: "card_coverage" },
    ]);
  });
});
