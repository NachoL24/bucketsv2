import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { suggestBucketExchanges } from "@/lib/exchange-buckets";
import { accountBalance, bucketEffectsByCurrency, bucketSliceEffects, combineSlices, reconcileByCurrency, toAssignByCurrency, type MovementLeg } from "./balances";

// Synthetic fixture: USD 1,000 cash, USD 900 assigned, USD 100 free.
// Convert USD 500 to ARS 800,000. No database or real user data is used.
const leg = (overrides: Partial<MovementLeg>): MovementLeg => ({
  type: "income", accountFromId: null, accountToId: null,
  amountFrom: null, amountTo: null, currencyTo: null,
  bucketId: null, bucketFromId: null, bucketToId: null,
  bucketDelta: null, reserveDelta: null, reserveCurrency: null,
  fxRate: null, bucketCurrency: null, ...overrides,
});
const income = leg({ accountToId: "usd-cash", amountTo: "1000", currencyTo: "USD" });
const exchange = leg({ type: "exchange", accountFromId: "usd-cash", accountToId: "ars-cash", amountFrom: "500", amountTo: "800000", currencyTo: "ARS", fxRate: "1600" });
const allocations = [{ sourceCurrency: "USD", allocated: "900" }];
const cash = (movements: MovementLeg[]) => [
  { currency: "USD", balance: accountBalance(movements, "usd-cash").toString() },
  { currency: "ARS", balance: accountBalance(movements, "ars-cash").toString() },
];
const buckets = [{ id: "ars-envelope", currency: "ARS" }];

describe("FX allocation mismatch diagnosis (synthetic, read-only reducers)", () => {
  it("reproduces negative unassigned USD after a cash-only exchange, with exact reconciliation", () => {
    expect(toAssignByCurrency(cash([income]), allocations)).toEqual([
      { currency: "USD", amount: "100" }, { currency: "ARS", amount: "0" },
    ]);
    const real = cash([income, exchange]);
    const free = toAssignByCurrency(real, allocations);
    expect(free).toEqual([{ currency: "USD", amount: "-400" }, { currency: "ARS", amount: "800000" }]);
    expect(reconcileByCurrency(real, allocations, [], free).every(r => r.isReconciled)).toBe(true);
  });

  it("an account exchange leaves a foreign reserve inside an ARS envelope unchanged", () => {
    const slices = combineSlices("ARS", allocations, bucketSliceEffects([exchange], "ars-envelope", "ARS"));
    expect(slices.firm.toString()).toBe("0");
    expect(slices.reserves.USD.toString()).toBe("900");
  });

  it("the existing suggestion cannot represent a foreign reserve without a same-name firm counterpart", () => {
    expect(suggestBucketExchanges([
      { id: "ars-envelope", name: "Demo", currency: "ARS", firm: "0", isPaymentBucket: false },
    ], "USD", "500", "800000")).toEqual([]);
  });

  it("only USD 400 of assignments need conversion if the USD 100 free portion is used first", () => {
    const cashAfter = cash([income, exchange]);
    // Proposed budget-only marking: reducer capability, NOT an implemented command.
    const budgetOnly = leg({ type: "bucket_transfer", bucketId: "ars-envelope", bucketCurrency: "ARS", bucketDelta: "640000", reserveCurrency: "USD", reserveDelta: "-400", fxRate: "1600" });
    const effects = bucketEffectsByCurrency([budgetOnly], buckets);
    expect(toAssignByCurrency(cashAfter, allocations, Object.entries(effects).map(([currency, effect]) => ({ currency, effect })))).toEqual([
      { currency: "USD", amount: "0" }, { currency: "ARS", amount: "160000" },
    ]);
    expect(cash([income, exchange, budgetOnly])).toEqual(cashAfter);
    const slices = combineSlices("ARS", allocations, bucketSliceEffects([budgetOnly], "ars-envelope", "ARS"));
    expect(slices.reserves.USD.toString()).toBe("500");
    expect(slices.firm.toString()).toBe("640000");
    expect(money(slices.reserves.USD).times(1600).plus(slices.firm).toString()).toBe("1440000");
  });

  it("converting all USD 500 of assignments also consumes the free USD 100: it is a distinct policy", () => {
    const effects = [{ currency: "USD", effect: "-500" }, { currency: "ARS", effect: "800000" }];
    expect(toAssignByCurrency(cash([income, exchange]), allocations, effects)).toEqual([
      { currency: "USD", amount: "100" }, { currency: "ARS", amount: "0" },
    ]);
  });

  it("recording another real exchange as a repair duplicates cash movements", () => {
    expect(cash([income, exchange, exchange])).toEqual([
      { currency: "USD", balance: "0" }, { currency: "ARS", balance: "1600000" },
    ]);
  });
});
