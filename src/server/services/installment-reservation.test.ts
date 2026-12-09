import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { planInstallmentReservation as plan } from "./installment-reservation";
import { planInstallmentConsumption } from "./slices";

describe("native installment reservation", () => {
  it("rounds every funded installment up without exchanging money", () => {
    const quote = plan(["300", "301"], "ARS", "USD", money(1745));
    expect(quote.amounts.map(x => x.toFixed())).toEqual(["0.172", "0.1725"]);
    expect(quote.full.toFixed()).toBe("0.3445");
  });
  it("keeps the exact approved partial amount", () => {
    expect(plan(["33.3333", "33.3333", "33.3334"], "ARS", "ARS", null, "20")
      .amounts.map(x => x.toFixed())).toEqual(["6.6666", "6.6667", "6.6667"]);
    expect(() => plan(["100"], "ARS", "USD", null)).toThrow("cotización");
    expect(() => plan(["100"], "ARS", "ARS", null, "101")).toThrow("superar");
  });
});

describe("consuming a dedicated native reserve", () => {
  it("uses the dedicated USD slice first and then the existing ARS category balance", () => {
    expect(planInstallmentConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "100",
      slices: { firm: money(90), reserves: { USD: money("0.02") } }, arsPerUsd: "1000",
    }, { sourceCurrency: "USD", amount: "0.05" })).toEqual({
      consumed: "0.05",
      plan: { firmPart: "50", coveredFirmPart: "50", reservePart: "0.05", reserveCurrency: "USD", fxArsPerUsd: "1000" },
    });
  });

  it("combines a dedicated firm slice with an ordinary foreign slice on a foreign charge", () => {
    expect(planInstallmentConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "1",
      slices: { firm: money(-100), reserves: { USD: money("0.5") } }, arsPerUsd: "1000",
    }, { sourceCurrency: "ARS", amount: "500" })).toEqual({
      consumed: "500",
      plan: { firmPart: "500", coveredFirmPart: "500", reservePart: "0.5", reserveCurrency: "USD", fxArsPerUsd: "1000" },
    });
  });

  it("caps dedicated consumption when the FX rate changed since funding", () => {
    expect(planInstallmentConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "100",
      slices: { firm: money(100), reserves: {} }, arsPerUsd: "2000",
    }, { sourceCurrency: "USD", amount: "0.1" })).toEqual({
      consumed: "0.05",
      plan: { firmPart: "0", coveredFirmPart: "0", reservePart: "0.05", reserveCurrency: "USD", fxArsPerUsd: "2000" },
    });
  });
});
