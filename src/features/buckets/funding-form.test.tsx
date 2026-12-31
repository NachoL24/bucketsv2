/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BudgetFundingForm, FondearForm } from "./funding-form";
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

it("assigns a fixed peso amount without selecting a currency or rate and reuses the retry key", () => {
  const submit = vi.fn();
  render(<BudgetFundingForm amount="50000" setAmount={() => {}} isPending={false} onSubmit={submit} />);
  expect(screen.getByLabelText("Fondear este mes (ARS)")).toBeInTheDocument();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  expect(screen.queryByText(/Cotización/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
  fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0][0]).toEqual({ amountArs: "50000", clientMutationId: expect.any(String) });
  expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0]);
});
