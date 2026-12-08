import { describe, expect, it } from "vitest";
import { reconstructCurrentLedgerAtClose } from "./budget-close-reconstruction";
import { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";

describe("historical envelope opening projection", () => {
  it("separates old surplus and deficit slices from next-month activity without FX", () => {
    const { envelopes: [row] } = projectHistoricalEnvelopeOpening([{
      id: "food", name: "Comida", currency: "ARS", paymentEnvelope: false,
      carryRiskPaymentEnvelopeIds: [],
      followingMonthAllocations: { firm: "0", reserves: {} },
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
    const common = { name: "Reserva", currency: "ARS", carryRiskPaymentEnvelopeIds: ["payment"],
      closingLedger: { firm: "-50", reserves: {} }, followingMonthAllocations: { firm: "50", reserves: {} },
      followingMonthWithAllocations: { firm: "200", reserves: {} } };
    const result = projectHistoricalEnvelopeOpening([
      { ...common, id: "protected", paymentEnvelope: false },
      { ...common, id: "payment", paymentEnvelope: true },
    ], ["protected"]);
    expect(result.canApply).toBe(false);
    expect(result.envelopes.every(row => row.priorDeficitFunding === null)).toBe(true);
    expect(result.envelopes.map(({ policy, opening, positiveReleased }) => [policy, opening, positiveReleased]))
      .toEqual([["protected", null, null], ["payment_reserve", null, null]]);
  });
  it("offers two labeled scenarios without treating matching prior deficits as new money", () => {
    const food = {
      id: "food", name: "Comida", currency: "ARS", paymentEnvelope: false, carryRiskPaymentEnvelopeIds: [],
      closingLedger: { firm: "-123456.78", reserves: { USD: "-2.03", EUR: "-15.01" } },
      followingMonthAllocations: { firm: "123456.78", reserves: { USD: "2.03", EUR: "15" } },
      followingMonthWithAllocations: { firm: "112432.68", reserves: { EUR: "15" } },
    };
    const other = { ...food, id: "another", closingLedger: { firm: "0", reserves: { EUR: "15" } } };
    const { envelopes } = projectHistoricalEnvelopeOpening([food, other], []);
    expect(envelopes[0]).toMatchObject({
      afterFollowingActivity: null,
      priorDeficitFunding: {
        basis: "native_compensation_bound_needs_confirmation",
        candidate: { firm: "123456.78", reserves: { USD: "2.03", EUR: "15" } },
        ifNewFunding: { firm: "112432.68", reserves: { EUR: "15" } },
        ifPriorDeficitCompensation: { firm: "-11024.1", reserves: { USD: "-2.03" } },
      },
    });
    expect(envelopes[1]).toMatchObject({ priorDeficitFunding: null, afterFollowingActivity: other.followingMonthWithAllocations });
    const uncertain = { ...food, carryRiskPaymentEnvelopeIds: ["payment"] };
    expect(projectHistoricalEnvelopeOpening([uncertain], []).envelopes[0]).toMatchObject({
      needsCoverageRecalculation: true,
      afterFollowingActivity: null,
      priorDeficitFunding: { ifNewFunding: null, ifPriorDeficitCompensation: null },
    });
  });
  it.each(["ARS", "USD"] as const)("flags uncertain %s card coverage even when the next-month net is zero", (currency) => {
    const november = new Date("2026-11-01");
    const december = new Date("2026-12-01");
    const isFirm = currency === "ARS";
    const gross = isFirm ? "5" : "1000";
    const base = {
      accountFromId: null, accountToId: null, amountFrom: null, amountTo: null,
      currencyTo: null, bucketId: "food", bucketFromId: null, bucketToId: null,
      bucketCurrency: "ARS", bucketDelta: null, reserveDelta: null, reserveCurrency: null, fxRate: null,
    };
    const reconstruction = reconstructCurrentLedgerAtClose({
      start: november, cutoff: december, followingEnd: new Date("2027-01-01"),
      asOf: new Date("2026-12-06"), periodStart: november, followingPeriodStart: december,
      accounts: [{ id: "visa", name: "Visa", type: "credit_card", currency: "ARS", paymentBucketId: "payment", createdAt: new Date("2026-10-01") }],
      envelopes: ["food", "payment", "other"].map(id => ({ id, name: id, currency: "ARS" })),
      periods: [
        { bucketId: "food", sourceCurrency: currency, periodStart: november, allocated: "10" },
        { bucketId: "food", sourceCurrency: currency, periodStart: december, allocated: "2" },
      ],
      legs: [
        { ...base, type: "credit_expense", occurredAt: new Date("2026-12-02"), accountToId: "visa",
          amountTo: gross, currencyTo: "ARS", bucketToId: "payment",
          bucketDelta: isFirm ? "-5" : "0", bucketCoveredDelta: isFirm ? "-5" : "0",
          reserveDelta: isFirm ? null : "-5", reserveCurrency: isFirm ? null : "USD" },
        { ...base, type: "adjustment", occurredAt: new Date("2026-12-04"),
          bucketDelta: isFirm ? "3" : null, reserveDelta: isFirm ? null : "3", reserveCurrency: isFirm ? null : "USD" },
      ],
    });
    expect(reconstruction.accounts[0]).toMatchObject({ followingMonthLedgerDelta: gross });
    expect(reconstruction.envelopes[0]).toMatchObject({ followingMonthWithAllocations: { firm: "0", reserves: {} } });
    const unprotected = projectHistoricalEnvelopeOpening(reconstruction.envelopes, []).envelopes;
    expect(unprotected[0]).toMatchObject({ needsCoverageRecalculation: true, afterFollowingActivity: null });
    expect(unprotected[1]).toMatchObject({ needsCoverageRecalculation: true, afterFollowingActivity: null });
    expect(unprotected[2]).toMatchObject({ needsCoverageRecalculation: false, afterFollowingActivity: { firm: "0", reserves: {} } });
    const protectedRows = projectHistoricalEnvelopeOpening(reconstruction.envelopes, ["food"]).envelopes;
    expect(protectedRows.every(row => !row.needsCoverageRecalculation)).toBe(true);
  });
  it.each([
    ["ARS", "50", "40", "-10"],
    ["ARS", "150", "140", "40"],
    ["USD", "50", "40", "-10"],
    ["USD", "150", "140", "40"],
  ] as const)("does not confirm a balance with %s funding of %s against a prior deficit", (currency, allocation, allNew, mostOld) => {
    const slice = (amount: string): { firm: string; reserves: Record<string, string> } => currency === "ARS" ? { firm: amount, reserves: {} } : { firm: "0", reserves: { USD: amount } };
    const [envelope] = projectHistoricalEnvelopeOpening([{
      id: "food", name: "Comida", currency: "ARS", paymentEnvelope: false, carryRiskPaymentEnvelopeIds: [],
      closingLedger: slice("-100"), followingMonthAllocations: slice(allocation), followingMonthWithAllocations: slice(allNew),
    }], []).envelopes;
    expect(envelope).toMatchObject({ afterFollowingActivity: null, priorDeficitFunding: {
      candidate: slice(allocation === "50" ? "50" : "100"),
      ifNewFunding: slice(allNew), ifPriorDeficitCompensation: slice(mostOld),
    } });
  });

  it.each(["ARS", "USD"] as const)("withholds both scenarios and Visa coverage for an originally uncovered charge with ambiguous %s funding", (currency) => {
    const november = new Date("2026-11-01");
    const december = new Date("2026-12-01");
    const reconstruction = reconstructCurrentLedgerAtClose({
      start: november, cutoff: december, followingEnd: new Date("2027-01-01"),
      asOf: new Date("2026-12-06"), periodStart: november, followingPeriodStart: december,
      accounts: [{ id: "visa", name: "Visa", type: "credit_card", currency: "ARS", paymentBucketId: "payment", createdAt: new Date("2026-10-01") }],
      envelopes: ["food", "payment"].map(id => ({ id, name: id, currency: "ARS" })),
      periods: [
        { bucketId: "food", sourceCurrency: currency, periodStart: november, allocated: "-100" },
        { bucketId: "food", sourceCurrency: currency, periodStart: december, allocated: "100" },
      ],
      legs: [{
        type: "credit_expense", occurredAt: new Date("2026-12-02"), accountFromId: null,
        accountToId: "visa", amountFrom: null, amountTo: "10", currencyTo: "ARS", bucketId: "food",
        bucketFromId: null, bucketToId: "payment", bucketCurrency: "ARS", bucketDelta: "-10",
        bucketCoveredDelta: "0", reserveDelta: null, reserveCurrency: null, fxRate: null,
      }],
    });
    const [source, payment] = projectHistoricalEnvelopeOpening(reconstruction.envelopes, []).envelopes;
    expect(source).toMatchObject({ needsCoverageRecalculation: true, afterFollowingActivity: null,
      priorDeficitFunding: { ifNewFunding: null, ifPriorDeficitCompensation: null } });
    expect(payment).toMatchObject({ needsCoverageRecalculation: true, afterFollowingActivity: null });
    expect(reconstruction.accounts[0].followingMonthLedgerDelta).toBe("10");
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
      followingMonthAllocations: { firm: "20", reserves: { USD: "1.05" } },
      followingMonthWithAllocations: { firm: "20", reserves: { USD: "1.05" } },
    });
  });
});
