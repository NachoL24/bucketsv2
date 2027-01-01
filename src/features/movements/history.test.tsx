/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { webFeatures } from "@/features/shared/client";
import { MovementHistory } from "./history";

const base = {
  type: "credit_expense", description: "Cena · CLP 50.000 · pendiente conciliar resumen",
  occurredAt: "2026-12-31T22:00:00-03:00", accountFrom: null, accountTo: "Mastercard",
  bucket: "Viaje", amountFrom: null, currencyFrom: null,
  amountTo: "50.25", currencyTo: "USD", ownAmount: "50.25", ownCurrency: "USD",
  sharedWith: null, aRecuperar: null, source: "mcp", ruleInfo: null,
};
describe("compact movement history", () => {
  it("preserves native amounts, dates, shares, and full detail in compact rows", async () => {
    const rows = [
      {...base, id: "a"},
      {...base, id: "b", description: "Supermercado", amountTo: "20", ownAmount: "10", sharedWith: "Contacto", aRecuperar: "10"},
      {...base, id: "c", description: "Cambio de prueba", type: "exchange", accountFrom: "Banco ARS", accountTo: "Banco USD", amountFrom: "160000", currencyFrom: "ARS", amountTo: "100", ownAmount: null, ownCurrency: null, occurredAt: "2026-12-30T12:00:00-03:00"},
      {...base, id: "d", description: "Pago en débito", type: "expense", accountFrom: "Banco ARS", accountTo: null, amountFrom: "123.45", currencyFrom: "ARS", amountTo: null, currencyTo: null, ownAmount: "123.45", ownCurrency: "ARS", occurredAt: "2026-12-30T10:00:00-03:00"},
    ];
    const client = { ...webFeatures, history: vi.fn().mockResolvedValue({ rows, count: rows.length, page: 0, accounts: [], buckets: [], totals: [] }) };
    render(<MovementHistory client={client} />);
    const dinner = (await screen.findByText("Cena", { exact: true })).closest("article")!;
    expect(within(dinner).getByText("−US$ 50,25")).toBeInTheDocument();
    expect(within(dinner).getByText("Nota: pendiente de conciliar")).toBeInTheDocument();
    expect(dinner.querySelector("details")).not.toHaveAttribute("open");
    fireEvent.click(dinner.querySelector("summary")!);
    expect(within(dinner).getByText(base.description)).toBeVisible();
    const shared = screen.getByText("Supermercado", { exact: true }).closest("article")!;
    expect(within(shared).getByText("−US$ 20,00")).toBeInTheDocument();
    expect(within(shared).getByText(/Tu parte: US\$ 10,00/)).toBeInTheDocument();
    fireEvent.click(shared.querySelector("summary")!);
    expect(within(shared).getByLabelText("Detalle del gasto")).toBeVisible();
    const exchange = screen.getByText("Cambio de prueba", { exact: true }).closest("article")!;
    expect(within(exchange).getByText("$ 160.000,00")).toBeInTheDocument();
    expect(within(exchange).getByText("→ US$ 100,00")).toBeInTheDocument();
    fireEvent.click(exchange.querySelector("summary")!);
    expect(within(exchange).getByRole("button", {name:"Convertir asignaciones"})).toBeVisible();
    const expense = screen.getByText("Pago en débito").closest("article")!;
    expect(within(expense).getByText("−$ 123,45")).toBeInTheDocument();
    fireEvent.click(expense.querySelector("summary")!);
    expect(within(expense).getByRole("button", {name:"Corregir pago a tarjeta"})).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 2 }).map(h => h.textContent)).toEqual([
      new Date(rows[0]!.occurredAt).toLocaleDateString("es-AR"),
      new Date(rows[2]!.occurredAt).toLocaleDateString("es-AR"),
    ]);
  });
});
