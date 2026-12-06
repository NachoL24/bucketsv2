import { describe, expect, it } from "vitest";
import { formatNativeCurrency } from "./format-native-currency";

describe("formatNativeCurrency", () => {
  it.each([
    ["99999999999999.9949", "ARS", "ARS 99.999.999.999.999,99"],
    ["99999999999999.9999", "USD", "USD 100.000.000.000.000,00"],
    ["-99999999999999.9949", "USD", "-USD 99.999.999.999.999,99"],
    ["-0.0150", "ARS", "-ARS 0,02"],
    ["1234.565", "ARS", "ARS 1.234,56"],
    ["0", "USD", "USD 0,00"],
  ] as const)("formats %s %s without float conversion", (amount, currency, expected) => {
    expect(formatNativeCurrency(amount, currency).replace(/\s/g, " ")).toBe(expected);
  });
});
