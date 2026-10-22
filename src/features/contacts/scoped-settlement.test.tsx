// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ScopedSettlement } from "./scoped-settlement";
afterEach(cleanup);
const props = () => ({
  selection: { recoveries: [{ id: "recovery-a", movementId: "move-a", currency: "ARS" as const, amount: "56980", description: "Gastos compartidos" }],
    debts: [{ id: "debt-a", movementId: "move-b", currency: "ARS" as const, amount: "6386.4", description: "Verdulería" }], blockedCurrencies: [] as string[] },
  accounts: [{ id: "bank", name: "Galicia", type: "bank" as const, currency: "ARS" as const }],
  contactId: "contact", requestId: "receipt-key", busy: false, submit: vi.fn().mockResolvedValue(undefined),
});
function choose() {
  fireEvent.click(screen.getByText("Liquidar gastos identificados"));
  fireEvent.click(screen.getByRole("button", { name: "Seleccionar todos los recuperos de ARS" }));
  fireEvent.click(screen.getByLabelText(/Verdulería/));
}
describe("shared web/mobile scoped settlement form", () => {
  it("previews only selected amounts and submits explicit IDs with one receipt key", () => {
    const p = props(); render(<ScopedSettlement {...p} />); choose();
    expect(screen.getByRole("status")).toHaveTextContent("50.593,60");
    expect(screen.getByRole("status")).toHaveTextContent("Los ajustes manuales no participan");
    fireEvent.click(screen.getByRole("button", { name: "Usar neto seleccionado" }));
    fireEvent.change(screen.getByLabelText("Cuenta del cobro seleccionado"), { target: { value: "bank" } });
    fireEvent.change(screen.getByLabelText("Motivo de la liquidación seleccionada"), { target: { value: "Cobro neto" } });
    fireEvent.click(screen.getByLabelText(/Confirmo la compensación seleccionada/));
    fireEvent.submit(screen.getByRole("button", { name: "Confirmar liquidación seleccionada" }).closest("form")!);
    expect(p.submit).toHaveBeenCalledWith(expect.objectContaining({ amount: "50593.6", accountId: "bank", reason: "Cobro neto", clientMutationId: "receipt-key", netMutual: true,
      scope: { recoveries: [{ id: "recovery-a", amount: "56980" }], debts: [{ id: "debt-a", amount: "6386.4" }] } }));
  });
  it("clears selections on currency change and never selects debt automatically", () => {
    render(<ScopedSettlement {...props()} />); choose();
    fireEvent.change(screen.getByLabelText("Moneda de la selección"), { target: { value: "USD" } });
    expect(screen.getByRole("button", { name: "Confirmar liquidación seleccionada" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Moneda de la selección"), { target: { value: "ARS" } });
    expect(screen.getByLabelText(/Verdulería/)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Confirmar liquidación seleccionada" })).toBeDisabled();
  });
  it("requires a reason, supports pure netting and disables controls while awaiting the result", () => {
    const p = props(); const view = render(<ScopedSettlement {...p} />); choose();
    expect(screen.getByLabelText("Motivo de la liquidación seleccionada")).toBeRequired();
    fireEvent.change(screen.getByLabelText("Operación seleccionada"), { target: { value: "offset" } });
    expect(screen.queryByLabelText("Cuenta del cobro seleccionado")).toBeNull();
    view.rerender(<ScopedSettlement {...p} busy />);
    expect(screen.getByRole("button", { name: "Confirmar liquidación seleccionada" })).toBeDisabled();
  });
});
