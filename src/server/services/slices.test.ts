import { describe, it, expect } from "vitest";
import Decimal from "decimal.js";
import { planSliceConsumption, RateRequiredError } from "./slices";

const slices = (firm: string, usd?: string) => ({
  firm: new Decimal(firm),
  reserves: (usd ? { USD: new Decimal(usd) } : {}) as Record<string, Decimal>,
});

describe("planSliceConsumption", () => {
  it("cross-moneda: consume la reserva de la moneda del gasto 1:1 primero", () => {
    // US$100 contra sobre ARS con US$30 reservados, rate usuario 1300.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "100",
      slices: slices("500000", "30"), arsPerUsd: "1300",
    });
    expect(plan).toEqual({
      firmPart: "91000", coveredFirmPart: "91000", reservePart: "30", reserveCurrency: "USD", fxArsPerUsd: "1300",
    });
  });

  it("cross-moneda sin reserva ni cotización: RATE_REQUIRED", () => {
    expect(() => planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "100",
      slices: slices("500000"), arsPerUsd: null,
    })).toThrow("RATE_REQUIRED");
    let thrown: unknown;
    try { planSliceConsumption({ bucketCurrency: "ARS", spendCurrency: "USD", amount: "100", slices: slices("500000"), arsPerUsd: null }); }
    catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(RateRequiredError);
  });

  it("cross-moneda sin reserva pero con cotización: todo firme, sin reserva", () => {
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "100",
      slices: slices("500000"), arsPerUsd: "1300",
    });
    expect(plan).toEqual({
      firmPart: "130000", coveredFirmPart: "130000", reservePart: "0", reserveCurrency: null, fxArsPerUsd: "1300",
    });
  });

  it("cross-moneda cubierto 100% por reserva: no necesita cotización", () => {
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "USD", amount: "20",
      slices: slices("0", "30"), arsPerUsd: null,
    });
    expect(plan).toEqual({ firmPart: "0", coveredFirmPart: "0", reservePart: "20", reserveCurrency: "USD", fxArsPerUsd: null });
  });

  it("misma moneda: firme primero, luego reservas a cotización de referencia (flujo 2)", () => {
    // $200.000 contra sobre ARS sin firme, con US$200 de reserva, ref 1300.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "200000",
      slices: slices("0", "200"), arsPerUsd: "1300",
    });
    expect(plan.firmPart).toBe("0");
    expect(plan.reservePart).toBe("153.8462"); // 200000/1300 redondeado a 4 dec (roundMoney)
    expect(plan.reserveCurrency).toBe("USD");
  });

  it("misma moneda: nunca bloquea — el excedente va al firme (negativo)", () => {
    // $300.000 contra firme $100.000 + US$100 @1300 ($130.000): sobran $70.000 → firme.
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "300000",
      slices: slices("100000", "100"), arsPerUsd: "1300",
    });
    expect(plan.firmPart).toBe("170000"); // 100000 cubiertos + 70000 en descubierto
    expect(plan.reservePart).toBe("100");
  });

  it("misma moneda sin referencia: todo firme (mono-moneda no ve nada raro)", () => {
    const plan = planSliceConsumption({
      bucketCurrency: "ARS", spendCurrency: "ARS", amount: "5000",
      slices: slices("100000"), arsPerUsd: null,
    });
    expect(plan).toEqual({ firmPart: "5000", coveredFirmPart: "5000", reservePart: "0", reserveCurrency: null, fxArsPerUsd: null });
  });
});
