import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { paymentReserveCoverage, type PaymentReserveState } from "./payment-reserve-coverage";

const base: PaymentReserveState = { currency: "ARS", sourceCurrency: "USD", debt: "650001.23", firm: "0", reserved: "700.1234", fxRateUsdArs: "1500" };
describe("payment reserve coverage ceiling", () => {
  it("retains the source-currency ceiling, without treating FX as cash", () => {
    const p = paymentReserveCoverage(base);
    expect(p).toMatchObject({ maxRelease: "266.7892", remainingAtMax: "433.3342", coverage: "1050185.1", usesEstimate: true, status: "available" });
    expect(new Decimal(p.remainingAtMax).times("1500").gte(base.debt)).toBe(true);
    expect(new Decimal(p.remainingAtMax).minus("0.0001").times("1500").lt(base.debt)).toBe(true);
  });
  it("uses the inverse currency pair without swapping the units", () => {
    expect(paymentReserveCoverage({ ...base, currency: "USD", sourceCurrency: "ARS", debt: "150", firm: "50", reserved: "200000", fxRateUsdArs: "1550" }))
      .toMatchObject({ maxRelease: "45000", remainingAtMax: "155000", usesEstimate: true });
  });
  it("does not require FX when same-currency funds cover the effective debt", () => {
    expect(paymentReserveCoverage({ ...base, firm: base.debt, fxRateUsdArs: null })).toMatchObject({ maxRelease: base.reserved, usesEstimate: false, status: "available", coverage: null });
    expect(paymentReserveCoverage({ ...base, debt: "-100", firm: "0", fxRateUsdArs: null })).toMatchObject({ maxRelease: base.reserved, usesEstimate: false });
  });
  it.each([null, "0", "-1"])("blocks estimated release for missing/invalid quote %s", fxRateUsdArs => {
    expect(paymentReserveCoverage({ ...base, fxRateUsdArs })).toMatchObject({ maxRelease: "0", status: "missing_fx", coverage: null });
  });
  it("includes a negative firm slice in the required coverage, even with card credit", () => {
    expect(paymentReserveCoverage({ ...base, debt: "0", firm: "-1500", reserved: "2" })).toMatchObject({ maxRelease: "1", remainingAtMax: "1" });
    expect(paymentReserveCoverage({ ...base, debt: "-1500", firm: "-1500", reserved: "2" })).toMatchObject({ maxRelease: "1", remainingAtMax: "1" });
  });
  it.each(["0", "-1", "1"])("never releases funds from an insufficient reserve %s", reserved => {
    expect(paymentReserveCoverage({ ...base, reserved })).toMatchObject({ maxRelease: "0", status: "no_excess" });
  });
  it("preserves precision for repeating FX ratios and persistence boundaries", () => {
    expect(paymentReserveCoverage({ ...base, debt: "1", reserved: "1", fxRateUsdArs: "3" })).toMatchObject({ maxRelease: "0.6666", remainingAtMax: "0.3334" });
    expect(paymentReserveCoverage({ ...base, debt: "99999999999999.9999", reserved: "99999999999999.9999", fxRateUsdArs: "1" })).toMatchObject({ maxRelease: "0" });
    expect(paymentReserveCoverage({ ...base, debt: "0", reserved: "100000000000000" })).toMatchObject({ maxRelease: "99999999999999.9999", remainingAtMax: "0.0001" });
  });
});
