// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HistoricalBudgetProjection } from "./historical-budget-projection";

const { mutate, reset, network, apply } = vi.hoisted(() => ({
  mutate: vi.fn(), reset: vi.fn(), apply: vi.fn(), network: { pending: false, canApply: false, funding: false },
}));
vi.mock("@/trpc/react", () => ({ api: { useUtils: () => ({ invalidate: vi.fn() }), overview: { confirmBudgetMonthClose: { useMutation: () => ({ mutate: apply, reset: vi.fn() }) }, previewBudgetMonthCloseCandidate: {
  useMutation: () => ({ mutate, reset, isPending: network.pending, data: { blockers: [], canApply: network.canApply, previewHash: "reviewed-hash", snapshot: {
    cashEvidence: { accounts: [{ accountId: "bank", opening: "match", closing: "match" }] },
    currentBudget: { currency: "ARS", toAssignBefore: "80", toAssignAfter: "110", totalSpendable: "110",
      carried: { protected: "30", postedCardDebt: "10", confirmedCardCoverage: "0", plannedInstallments: "5", contactPayables: "0" } },
    installments: { posted: [], pending: [], possibleOverlaps: [] },
    opening: network.funding ? { envelopes: [
      { id: "old", name: "Compras", needsCoverageRecalculation: true, priorDeficitFunding: {} },
      { id: "new", name: "Deporte", needsCoverageRecalculation: false, priorDeficitFunding: {} },
    ] } : undefined,
  } } }),
} } } }));

it("submits only cash references and hides the result when evidence changes", () => {
  render(<HistoricalBudgetProjection month="2026-11" accounts={[
    { id: "bank", name: "Caja", currency: "ARS", type: "bank", relevantAtCutoff: true },
    { id: "card", name: "Tarjeta", currency: "ARS", type: "credit_card", relevantAtCutoff: true },
    { id: "later", name: "Caja nueva", currency: "USD", type: "wallet", relevantAtCutoff: false },
  ]} protection={{ protectedAccountIds: ["bank"], protectedBuckets: [] }} />);
  fireEvent.click(screen.getByText("Ver apertura del presupuesto"));
  fireEvent.click(screen.getByText("Comparar saldos de caja (opcional)"));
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

it("requires explicit approval of the currently visible historical preview", () => {
  network.canApply = true;
  try {
    render(<HistoricalBudgetProjection month="2026-11" accounts={[{ id: "bank", name: "Caja", currency: "ARS", type: "bank", relevantAtCutoff: true }]} protection={{ protectedAccountIds: [], protectedBuckets: [] }} />);
    fireEvent.click(screen.getByText("Ver apertura del presupuesto"));
    fireEvent.click(screen.getByRole("button", { name: "Calcular apertura" }));
    const submit = screen.getByRole("button", { name: "Aplicar cierre mensual" });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /confirmo este cierre/i }));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(apply).toHaveBeenCalledWith({
      plan: { month: "2026-11", accountAnchors: [], protectedAccountIds: [], protectedBuckets: [] },
      previewHash: "reviewed-hash", confirm: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Calcular apertura" }));
    expect(screen.getByRole("button", { name: "Aplicar cierre mensual" })).toBeDisabled();
  } finally { network.canApply = false; }
});

it("quotes a mixed plan and requires a new preview when a reviewed choice changes", () => {
  network.funding = true;
  try {
    render(<HistoricalBudgetProjection month="2026-11" accounts={[]} protection={{ protectedAccountIds: [], protectedBuckets: [] }} />);
    fireEvent.click(screen.getByText("Ver apertura del presupuesto"));
    fireEvent.click(screen.getByRole("button", { name: "Calcular apertura" }));
    const old = screen.getByRole("combobox", { name: "Compras" });
    const current = screen.getByRole("combobox", { name: "Deporte" });
    const quote = screen.getByRole("button", { name: "Recalcular con estas decisiones" });
    fireEvent.change(old, { target: { value: "prior_deficit" } });
    fireEvent.change(current, { target: { value: "new_funding" } });
    expect(quote).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /mantener las reservas/i }));
    mutate.mockImplementationOnce(() => { network.canApply = true; });
    fireEvent.click(quote);
    expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ fundingResolution: {
      preservePostedCardCoverage: true,
      allocations: [{ bucketId: "old", use: "prior_deficit" }, { bucketId: "new", use: "new_funding" }],
    } }));
    fireEvent.click(screen.getByRole("checkbox", { name: /confirmo este cierre/i }));
    expect(screen.getByRole("button", { name: "Aplicar cierre mensual" })).toBeEnabled();
    fireEvent.change(old, { target: { value: "new_funding" } });
    expect(screen.queryByRole("button", { name: "Aplicar cierre mensual" })).toBeNull();
  } finally {
    network.funding = false;
    network.canApply = false;
  }
});
