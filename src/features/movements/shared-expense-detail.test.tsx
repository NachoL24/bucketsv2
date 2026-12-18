/** @vitest-environment jsdom */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SharedExpenseDetail, isSharedExpense } from "./shared-expense-detail";

const card = {
  type: "credit_expense", sharedWith: "Compañero", aRecuperar: "8000",
  ownAmount: "12000", ownCurrency: "ARS", amountFrom: null, amountTo: "20000",
  currencyFrom: null, currencyTo: "ARS",
};

describe("detalle de gastos compartidos", () => {
  it("separa lo que pagué, mi parte y el recupero original, no el saldo actual", () => {
    expect(isSharedExpense(card)).toBe(true);
    render(<SharedExpenseDetail row={card} />);
    const detail = within(screen.getByLabelText("Detalle del gasto"));
    for (const v of ["Vos", "Compañero", "$ 20.000,00", "$ 12.000,00", "A recuperar al registrar", "$ 8.000,00"]) {
      expect(detail.getByText(v)).toBeInTheDocument();
    }
    expect(detail.queryByText(/pendiente/i)).not.toBeInTheDocument();
  });

  it("muestra quién pagó sin inventar el total ni sugerir un débito", () => {
    const contact = { ...card, type: "contact_expense", paidByContact: "Contacto de prueba",
      sharedWith: null, aRecuperar: null, amountTo: null, currencyTo: null, ownAmount: "15000" };
    expect(isSharedExpense(contact)).toBe(true);
    render(<SharedExpenseDetail row={contact} />);
    expect(screen.getByText("Contacto de prueba")).toBeInTheDocument();
    expect(screen.getByText("No registrado")).toBeInTheDocument();
    expect(screen.getByText("$ 15.000,00")).toBeInTheDocument();
    expect(screen.getByText(/sin descontar plata de tu banco/)).toBeInTheDocument();
    expect(isSharedExpense({ ...card, sharedWith: null })).toBe(false);
  });
});
