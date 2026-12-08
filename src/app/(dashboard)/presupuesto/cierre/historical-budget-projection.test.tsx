// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HistoricalBudgetProjection } from "./historical-budget-projection";

const { mutate, reset, network } = vi.hoisted(() => ({
  mutate: vi.fn(), reset: vi.fn(), network: { pending: false },
}));
vi.mock("@/trpc/react", () => ({ api: { overview: { previewBudgetMonthCloseCandidate: {
  useMutation: () => ({ mutate, reset, isPending: network.pending, data: { blockers: [], snapshot: {
    cashEvidence: { accounts: [{ accountId: "bank", opening: "match", closing: "match" }] },
    currentBudget: { currency: "ARS", toAssignBefore: "80", toAssignAfter: "110", totalSpendable: "110",
      carried: { protected: "30", postedCardDebt: "10", confirmedCardCoverage: "0", plannedInstallments: "5", contactPayables: "0" } },
    installments: { posted: [], pending: [], possibleOverlaps: [] },
  } } }),
} } } }));

it("submits only cash references and hides the result when evidence changes", () => {
  render(<HistoricalBudgetProjection month="2026-11" accounts={[
    { id: "bank", name: "Caja", currency: "ARS", type: "bank", relevantAtCutoff: true },
    { id: "card", name: "Tarjeta", currency: "ARS", type: "credit_card", relevantAtCutoff: true },
    { id: "later", name: "Caja nueva", currency: "USD", type: "wallet", relevantAtCutoff: false },
  ]} protection={{ protectedAccountIds: ["bank"], protectedBuckets: [] }} />);
  fireEvent.click(screen.getByText("Comparar extractos y ver la apertura"));
  const group = screen.getByRole("group", { name: "Caja (ARS)" });
  expect(screen.queryByRole("group", { name: /Tarjeta|Caja nueva/ })).toBeNull();
  fireEvent.change(within(group).getByLabelText("Apertura"), { target: { value: "100,50" } });
  fireEvent.change(within(group).getByLabelText("Fin de mes"), { target: { value: "200" } });
  fireEvent.click(screen.getByRole("button", { name: "Calcular apertura" }));
  expect(reset).toHaveBeenCalledTimes(1);
  expect(mutate).toHaveBeenCalledWith({ month: "2026-11", accountAnchors: [
    { accountId: "bank", currency: "ARS", opening: "100.50", closing: "200" },
  ], protectedAccountIds: ["bank"], protectedBuckets: [] });
  expect(screen.getByText("Con la apertura simulada")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /aplicar|confirmar/i })).toBeNull();
  fireEvent.change(within(group).getByLabelText("Fin de mes"), { target: { value: "201" } });
  expect(screen.queryByText("Con la apertura simulada")).toBeNull();
  mutate.mockImplementationOnce(() => { network.pending = true; });
  fireEvent.click(screen.getByRole("button", { name: "Calcular apertura" }));
  expect(screen.getByText("Calculando apertura…")).toBeTruthy();
  expect(screen.queryByText("Con la apertura simulada")).toBeNull();
  network.pending = false;
});
