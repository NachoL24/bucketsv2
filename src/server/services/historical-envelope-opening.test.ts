import { describe, expect, it } from "vitest";
import { reconstructCurrentLedgerAtClose } from "./budget-close-reconstruction";
import { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";

describe("historical envelope opening projection", () => {
  it("separates old surplus and deficit slices from next-month activity without FX", () => {
    const { envelopes: [row] } = projectHistoricalEnvelopeOpening([{
      id: "food", name: "Comida", currency: "ARS", paymentEnvelope: false,
      closingLedger: { firm: "100000", reserves: { USD: "-2.03" } },
      followingMonthWithAllocations: { firm: "-5300.10", reserves: { USD: "4.2" } },
    }], []);
    expect(row).toMatchObject({
      opening: { firm: "0", reserves: {} },
      positiveReleased: { firm: "100000", reserves: {} },
      negativeStayed: { firm: "0", reserves: { USD: "-2.03" } },
      afterFollowingActivity: { firm: "-5300.10", reserves: { USD: "4.2" } },
    });
  });
  it("preserves protected envelopes and payment reserves, regardless of sign", () => {
    const common = { name: "Reserva", currency: "ARS",
      closingLedger: { firm: "-50", reserves: {} }, followingMonthWithAllocations: { firm: "200", reserves: {} } };
    const result = projectHistoricalEnvelopeOpening([
      { ...common, id: "protected", paymentEnvelope: false },
      { ...common, id: "payment", paymentEnvelope: true },
    ], ["protected"]);
    expect(result.canApply).toBe(false);
    expect(result.envelopes.map(({ policy, opening, positiveReleased }) => [policy, opening, positiveReleased]))
      .toEqual([["protected", null, null], ["payment_reserve", null, null]]);
  });
  it("keeps funding in its own month and keeps its native currency", () => {
    const november = new Date("2026-11-01");
    const december = new Date("2026-12-01");
    const january = new Date("2027-01-01");
    const reconstruction = reconstructCurrentLedgerAtClose({
      start: november, cutoff: december, followingEnd: january, asOf: new Date("2026-12-06"),
      periodStart: november, followingPeriodStart: december,
      legs: [], accounts: [], envelopes: [{ id: "food", name: "Comida", currency: "ARS" }],
      periods: [
        { bucketId: "food", sourceCurrency: "ARS", periodStart: november, allocated: "100" },
        { bucketId: "food", sourceCurrency: "ARS", periodStart: december, allocated: "20" },
        { bucketId: "food", sourceCurrency: "USD", periodStart: december, allocated: "1.05" },
        { bucketId: "food", sourceCurrency: "ARS", periodStart: january, allocated: "1000" },
      ],
    });
    expect(reconstruction.envelopes[0]).toMatchObject({
      closingLedger: { firm: "100", reserves: {} },
      followingMonthMovementDelta: { firm: "0", reserves: {} },
      followingMonthWithAllocations: { firm: "20", reserves: { USD: "1.05" } },
    });
  });
});
