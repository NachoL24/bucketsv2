import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { planBudgetMonthCloseOffsets, planNativeCashCloseOffsets, planRecordedCoverageScenario, resolveCloseFunding } from "./budget-month-close-offsets";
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

it("models native funding alternatives without adjusting payment or protected envelopes", () => {
  const mixed = row({
    closingLedger: { firm: "-120", reserves: { USD: "-3" } },
    followingMonthAllocations: { firm: "70", reserves: { USD: "5" } },
    carryRiskPaymentEnvelopeIds: ["visa"],
  });
  const opening = projectHistoricalEnvelopeOpening([mixed, row({ id: "visa", paymentEnvelope: true }),
    row({ id: "emergency" })], ["emergency"]);
  expect(planRecordedCoverageScenario(opening, false)).toEqual([
    { bucketId: "super", currency: "ARS", amount: "120" },
    { bucketId: "super", currency: "USD", amount: "3" },
  ]);
  expect(planRecordedCoverageScenario(opening, true)).toEqual([
    { bucketId: "super", currency: "ARS", amount: "50" },
  ]);
  expect(planBudgetMonthCloseOffsets(opening).offsets).toEqual([]);
});

it("releases only allocations that covered a prior deficit, even if that deficit was credit", () => {
  const old = row({ id: "old", closingLedger: { firm: "-100", reserves: { USD: "-2" } },
    followingMonthAllocations: { firm: "120", reserves: { USD: "1" } } });
  const current = row({ id: "new", closingLedger: { firm: "-60", reserves: {} },
    followingMonthAllocations: { firm: "60", reserves: {} } });
  const opening = projectHistoricalEnvelopeOpening([old, current], []);
  const settled = [old, current].map(({ id, currency }) => ({ id, currency, closingSettledLedger: { firm: "0", reserves: {} } }));
  const resolved = resolveCloseFunding(opening, settled, [
    { bucketId: "old", use: "prior_deficit" }, { bucketId: "new", use: "new_funding" },
  ], true);
  expect(resolved).toEqual({
    blockers: [],
    offsets: [
      { bucketId: "new", currency: "ARS", amount: "60" },
      { bucketId: "old", currency: "USD", amount: "1" },
    ],
    nativeCashOffsets: [
      { bucketId: "old", currency: "ARS", amount: "-100" },
      { bucketId: "old", currency: "USD", amount: "-1" },
    ],
    releasedFunding: [
      { bucketId: "old", currency: "ARS", amount: "100" },
      { bucketId: "old", currency: "USD", amount: "1" },
    ],
  });
});

describe("native cash reconciliation at monthly opening", () => {
  it("credits real surplus and clears settled deficits, without charging a card deficit again", () => {
    const offsets = [
      { bucketId: "left", currency: "ARS", amount: "-70" },
      { bucketId: "mix", currency: "ARS", amount: "30" },
      { bucketId: "card", currency: "ARS", amount: "25" },
    ];
    const rows = [
      { id: "left", currency: "ARS", closingSettledLedger: { firm: "100", reserves: {} } },
      { id: "mix", currency: "ARS", closingSettledLedger: { firm: "-10", reserves: {} } },
      { id: "card", currency: "ARS", closingSettledLedger: { firm: "0", reserves: {} } },
    ];
    expect(planNativeCashCloseOffsets(offsets, rows)).toEqual([
      offsets[0], { ...offsets[1], amount: "10" },
    ]);
  });
});
