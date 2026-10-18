/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FondearForm } from "./funding-form";
it("requires an explicit rate for foreign funding and clears it when changing source", () => {
  const submit = vi.fn();
  render(
    <FondearForm
      bucketCurrency="ARS"
      isMultiCurrency
      accounts={[
        { id: "a", name: "USD cash", currency: "USD", type: "cash" },
        { id: "b", name: "ARS cash", currency: "ARS", type: "cash" },
      ]}
      amount="25"
      setAmount={() => {}}
      isPending={false}
      onSubmit={submit}
    />,
  );
  fireEvent.change(screen.getByLabelText("¿Con qué moneda fondeás?"), {
    target: { value: "USD" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Cotización/), {
    target: { value: "1300" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
  expect(submit).toHaveBeenLastCalledWith({
    amount: "25",
    sourceCurrency: "USD",
    indicativeRate: "1300",
  });
  fireEvent.change(screen.getByLabelText("¿Con qué moneda fondeás?"), {
    target: { value: "ARS" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
  expect(submit).toHaveBeenLastCalledWith({ amount: "25" });
});
