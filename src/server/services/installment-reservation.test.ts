import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { planInstallmentReservation as plan } from "./installment-reservation";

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
