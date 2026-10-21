/** @vitest-environment jsdom */
import React from "react";
Object.assign(globalThis, { React });
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DashboardOverview } from "./dashboard-overview";
import { formatCurrency } from "@/lib/format";
const { overview, history, recoveries, setFxRate } = vi.hoisted(() => ({ overview: vi.fn(), history: vi.fn(), recoveries: vi.fn(), setFxRate: vi.fn() }));
vi.mock("@/trpc/react", () => ({ api: {
  overview: { get: { useQuery: overview } },
  movement: { list: { useQuery: history } }, recovery: { list: { useQuery: recoveries } },
  user: { setFxRate: { useMutation: () => ({ mutateAsync: setFxRate, isPending: false }) } },
} }));
const fixture = () => ({
  accounts: [{ id: "a", name: "Synthetic account", type: "bank", currency: "ARS", balance: "100000", paymentBucketId: null }],
  buckets: [], toAssign: [{ currency: "ARS", amount: "100000" }], reconciliation: [], fxRateUsdArs: null,
  netWorth: { netWorthArs: null, netWorthUsd: null, assetsByCurrency: [{ currency: "ARS", amount: "100000" }], cardDebtByCurrency: [], contactCreditByCurrency: [], contactDebtByCurrency: [], legacyRecoveryByCurrency: [], netWorthByCurrency: [{ currency: "ARS", amount: "100000" }] },
  summary: {
    totals: [], overspentBucketIds: [], reconciliationIssues: [], recentMovements: [],
    recoveryTotals: [{ currency: "ARS", total: "54801.466", count: 2 }],
  },
});
beforeEach(() => {
  vi.clearAllMocks(); overview.mockReturnValue({ data: fixture(), isLoading: false, error: null, refetch: vi.fn() });
  history.mockImplementation(() => { throw new Error("Dashboard must not fetch full history"); });
  recoveries.mockImplementation(() => { throw new Error("Dashboard must not fetch recovery lists"); });
});
describe("dashboard read model", () => {
  it("keeps one primary movement action and personalization in the A summary header", () => {
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    expect(screen.queryByRole("link", { name: "Registrar" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Registrar movimiento" })).toHaveLength(1);
    expect(screen.getByRole("link", {name: "Registrar movimiento"})).toHaveAttribute("href", "/movimientos/nuevo");
    fireEvent.click(screen.getByRole("button", { name: "Personalizar" }));
    expect(screen.getByText(/El panorama patrimonial y las alertas de integridad/)).toBeVisible();
  });
  it("uses backend recovery totals without requesting history or recovery lists", () => {
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    expect(screen.getByText("A recuperar · ARS")).toBeInTheDocument();
    expect(screen.getByText(formatCurrency("54801.466", "ARS"))).toBeInTheDocument();
    expect(history).not.toHaveBeenCalled(); expect(recoveries).not.toHaveBeenCalled();
  });
  it("hides recoveries when the backend reports none", () => {
    const data = fixture(); data.summary.recoveryTotals = [];
    overview.mockReturnValue({ data, isLoading: false, error: null });
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    expect(screen.queryByText(/A recuperar ·/)).not.toBeInTheDocument();
  });
  it("shows nominal net worth without FX, with a clear conversion prompt", () => {
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    const section = screen.getByRole("region", { name: "Patrimonio total" });
    expect(within(section).getByText(/Nominal ARS/)).toBeInTheDocument();
    expect(within(section).getAllByText(formatCurrency("100000", "ARS")).length).toBeGreaterThan(0);
    expect(within(section).getAllByText(/Requiere una cotización/)).toHaveLength(2);
  });
  it("explains the empty net-worth state", () => {
    const data = fixture(); data.accounts = [];
    overview.mockReturnValue({ data, isLoading: false, error: null });
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    expect(screen.getByText(/Agregá una cuenta para empezar/)).toBeInTheDocument();
  });
  it("displays both conversions and the explicit rate", () => {
    const data = { ...fixture(), fxRateUsdArs: "1000", netWorth: { ...fixture().netWorth, netWorthArs: "100000", netWorthUsd: "100" } };
    overview.mockReturnValue({ data, isLoading: false, error: null });
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    const section = screen.getByRole("region", { name: "Patrimonio total" });
    expect(within(section).getByText(formatCurrency("100", "USD"))).toBeInTheDocument();
    expect(within(section).getByText(/Cotización de referencia:/)).toHaveTextContent(formatCurrency("1000", "ARS"));
    expect(within(section).queryByText(/Requiere una cotización/)).not.toBeInTheDocument();
  });

  it("edits the reference rate through the existing authenticated mutation", () => {
    render(<DashboardOverview greeting="Synthetic" userId="test-user" />);
    fireEvent.click(screen.getByRole("button", { name: "Editar cotización" }));
    fireEvent.change(screen.getByLabelText("Dólar de referencia"), { target: { value: "1250" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cotización" }));

    expect(setFxRate).toHaveBeenCalledWith({ rate: "1250" });
  });
});
