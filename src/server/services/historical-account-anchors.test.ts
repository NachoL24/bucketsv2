import { describe, expect, it } from "vitest";
import { budgetCloseCutoffInput, budgetCloseCutoffQueryInput } from "./budget-close-cutoff";
import { assessHistoricalCashEvidence, compareHistoricalAccountAnchors } from "./historical-account-anchors";

const ars = "00000000-0000-4000-8000-000000000001";
const usd = "00000000-0000-4000-8000-000000000002";
const month = "2026-11";
const accounts = [
  { id: ars, currency: "ARS", openingLedger: "0", closingLedger: "99999999999999.9949" },
  { id: usd, currency: "USD", openingLedger: "12", closingLedger: "10" },
];

describe("historical account evidence", () => {
  it("preserves a decimal difference smaller than a cent without touching the input ledger", () => {
    const before = structuredClone(accounts);
    const { accounts: rows, source } = compareHistoricalAccountAnchors(accounts, [
      { accountId: ars, currency: "ARS", opening: "0.0000", closing: "99999999999999.9940" },
      { accountId: usd, currency: "USD", closing: "10" },
    ]);
    expect(source).toBe("user_supplied_not_persisted");
    expect(rows[0].opening.status).toBe("match");
    expect(rows[0].closing).toMatchObject({ status: "mismatch", difference: "0.0009" });
    expect(rows[1].opening.status).toBe("missing");
    expect(rows[1].closing.status).toBe("match");
    expect(accounts).toEqual(before);
  });

  it("does not use foreign currency evidence or treat a missing anchor as zero", () => {
    const { accounts: rows } = compareHistoricalAccountAnchors(accounts, [
      { accountId: ars, currency: "USD", closing: "0" },
    ]);
    expect(rows[0]).toMatchObject({ currencyMismatch: true, closing: { status: "missing", difference: null } });
    expect(rows[1]).toMatchObject({ currencyMismatch: false, closing: { status: "missing", difference: null } });
  });

  it("keeps statement amounts out of the legacy URL query contract", () => {
    const query = { month, reconstruct: true };
    const evidence = { ...query, accountAnchors: [{ accountId: ars, currency: "ARS", closing: "1" }] };
    expect(budgetCloseCutoffQueryInput.safeParse(query).success).toBe(true);
    expect(budgetCloseCutoffQueryInput.safeParse(evidence).success).toBe(false);
    expect(budgetCloseCutoffInput.safeParse(evidence).success).toBe(true);
  });

  it("rejects duplicated, empty or noncanonical evidence before reading data", () => {
    const entry = { accountId: ars, currency: "ARS", opening: "-0.0001" };
    expect(budgetCloseCutoffInput.safeParse({ month, accountAnchors: [entry] }).success).toBe(true);
    for (const accountAnchors of [[entry, entry], [{ ...entry, opening: undefined }], [
      { ...entry, opening: "1e4" },
    ], [{ ...entry, opening: "1.23456" }], [{ ...entry, opening: 0 }]]) {
      expect(budgetCloseCutoffInput.safeParse({ month, accountAnchors }).success).toBe(false);
    }
  });
});

describe("budget-close cash evidence", () => {
  const scoped = [
    { ...accounts[0], type: "bank", relevantAtCutoff: true },
    { ...accounts[1], type: "wallet", relevantAtCutoff: false },
    { id: "card", currency: "ARS", openingLedger: "10", closingLedger: "20", type: "credit_card", relevantAtCutoff: true },
  ];

  it("requires both native cash anchors; separates credit and accounts created after the cut", () => {
    const assess = (anchors: Parameters<typeof compareHistoricalAccountAnchors>[1]) =>
      assessHistoricalCashEvidence(scoped, compareHistoricalAccountAnchors(scoped, anchors));
    const complete = { accountId: ars, currency: "ARS" as const, opening: "0", closing: "99999999999999.9949" };
    expect(assess([complete])).toEqual({
      allCashAnchorsMatch: true,
      accounts: [{ accountId: ars, currency: "ARS", opening: "match", closing: "match" }],
    });
    expect(assess([{ ...complete, opening: undefined }])).toMatchObject({
      allCashAnchorsMatch: false, accounts: [{ opening: "missing", closing: "match" }],
    });
    expect(assess([{ ...complete, currency: "USD" }])).toMatchObject({
      allCashAnchorsMatch: false, accounts: [{ opening: "currency_mismatch", closing: "currency_mismatch" }],
    });
    expect(assess([{ ...complete, closing: "99999999999999.9948" }])).toMatchObject({
      allCashAnchorsMatch: false, accounts: [{ closing: "mismatch" }],
    });
  });
});
