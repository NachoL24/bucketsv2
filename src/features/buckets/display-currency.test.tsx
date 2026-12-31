/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount, envelopeDisplayAmounts } from "./display-currency";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("envelope display equivalents", () => {
  it("keeps the authoritative ARS amount and marks the USD equivalent approximate", () => {
    expect(envelopeDisplayAmounts("960000", "ARS", "1600", "ARS")).toEqual({
      primary: { value: "960000", currency: "ARS", approximate: false },
      secondary: { value: "600", currency: "USD", approximate: true },
    });
    expect(envelopeDisplayAmounts("-16000", "ARS", "1600", "USD")).toEqual({
      primary: { value: "-10", currency: "USD", approximate: true },
      secondary: { value: "-16000", currency: "ARS", approximate: false },
    });
  });
  it("preserves a native USD reserve and converts the displayed ARS reference", () => {
    expect(envelopeDisplayAmounts("2500", "USD", "1600", "ARS")).toEqual({
      primary: { value: "4000000", currency: "ARS", approximate: true },
      secondary: { value: "2500", currency: "USD", approximate: false },
    });
  });
  it("does not invent a valuation for missing coverage or invalid/missing rates", () => {
    expect(envelopeDisplayAmounts(null, "ARS", "1600", "USD")).toBeNull();
    for(const rate of [null, "0", "-1", "bad"]) expect(envelopeDisplayAmounts("300", "ARS", rate, "USD")).toEqual({
      primary: { value: "300", currency: "ARS", approximate: false },
    });
  });
  it("switches order consistently across mounts, but retains native card denomination", () => {
    const { unmount } = render(<><EnvelopeCurrencyToggle fxRate="1600" /><div data-testid="ordinary"><EnvelopeDisplayAmount amount="120000" currency="ARS" fxRate="1600" /></div><div data-testid="reserve"><EnvelopeDisplayAmount amount="900" currency="USD" fxRate="1600" nativeFirst /></div></>);
    const ordinary = screen.getByTestId("ordinary");
    expect(ordinary.querySelector("strong")).toHaveTextContent("$ 120.000,00");
    expect(within(ordinary).getByText("≈ US$ 75,00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "USD" }));
    expect(ordinary.querySelector("strong")).toHaveTextContent("≈ US$ 75,00");
    expect(screen.getByTestId("reserve").querySelector("strong")).toHaveTextContent("US$ 900,00");
    unmount();
    render(<EnvelopeDisplayAmount amount="120000" currency="ARS" fxRate="1600" />);
    expect(screen.getByText("≈ US$ 75,00").tagName).toBe("STRONG");
  });
  it("renders coverage unavailable without an amount in either currency", () => {
    render(<><EnvelopeCurrencyToggle fxRate={null}/><EnvelopeDisplayAmount amount={null} currency="ARS" fxRate="1600"/></>);
    expect(screen.getByRole("button", {name:"USD"})).toBeDisabled();
    expect(screen.getByText("Sin cobertura")).toBeInTheDocument();
    expect(screen.queryByText(/US\$/)).toBeNull();
  });
});
