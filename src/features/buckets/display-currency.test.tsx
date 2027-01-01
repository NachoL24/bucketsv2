/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount, envelopeDisplayAmount } from "./display-currency";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("envelope display currency", () => {
  it("marks projected spending room estimated in either selected denomination", () => {
    expect(envelopeDisplayAmount("960000", "ARS", "1600", "ARS", true)).toEqual(
      { value: "960000", currency: "ARS", approximate: true });
    expect(envelopeDisplayAmount("-16000", "ARS", "1600", "USD", true)).toEqual(
      { value: "-10", currency: "USD", approximate: true });
  });
  it("keeps a native ledger amount exact and marks conversions approximate", () => {
    expect(envelopeDisplayAmount("2500", "USD", "1600", "ARS")).toEqual(
      { value: "4000000", currency: "ARS", approximate: true });
    expect(envelopeDisplayAmount("2500", "USD", "1600", "USD")).toEqual(
      { value: "2500", currency: "USD", approximate: false });
  });
  it("does not invent a valuation for missing coverage or invalid/missing rates", () => {
    expect(envelopeDisplayAmount(null, "ARS", "1600", "USD")).toBeNull();
    for(const rate of [null, "0", "-1", "bad"]) expect(envelopeDisplayAmount("300", "ARS", rate, "USD")).toEqual(
      { value: "300", currency: "ARS", approximate: false });
  });
  it("replaces the amount consistently across mounts and retains native card denomination", () => {
    const { unmount } = render(<><EnvelopeCurrencyToggle fxRate="1600" /><div data-testid="ordinary"><EnvelopeDisplayAmount amount="120000" currency="ARS" fxRate="1600" estimated /></div><div data-testid="reserve"><EnvelopeDisplayAmount amount="900" currency="USD" fxRate="1600" nativeOnly /></div></>);
    const ordinary = screen.getByTestId("ordinary");
    expect(ordinary.querySelector("strong")).toHaveTextContent("≈ $ 120.000,00");
    expect(within(ordinary).queryByText(/US\$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "USD" }));
    expect(ordinary.querySelector("strong")).toHaveTextContent("≈ US$ 75,00");
    expect(within(ordinary).queryByText(/120\.000/)).toBeNull();
    expect(screen.getByTestId("reserve").querySelector("strong")).toHaveTextContent("US$ 900,00");
    expect(within(screen.getByTestId("reserve")).queryByText(/≈/)).toBeNull();
    unmount();
    render(<EnvelopeDisplayAmount amount="120000" currency="ARS" fxRate="1600" estimated />);
    expect(screen.getByText("≈ US$ 75,00").tagName).toBe("STRONG");
  });
  it("renders coverage unavailable without an amount in either currency", () => {
    render(<><EnvelopeCurrencyToggle fxRate={null}/><EnvelopeDisplayAmount amount={null} currency="ARS" fxRate="1600"/></>);
    expect(screen.getByRole("button", {name:"USD"})).toBeDisabled();
    expect(screen.getByText("Sin cobertura")).toBeInTheDocument();
    expect(screen.queryByText(/US\$/)).toBeNull();
  });
});
