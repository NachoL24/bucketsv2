/** @vitest-environment jsdom */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DashboardContent } from "./content";
import { moduleIds, preset } from "./preferences";
import type { getOverview } from "@/server/services/overview";

type Overview = Awaited<ReturnType<typeof getOverview>>;

function overview(): Overview {
  return {
    accounts: [
      { id: "bank", name: "Banco", type: "bank", currency: "ARS", paymentBucketId: null, balance: "180000" },
      { id: "cash", name: "Efectivo", type: "cash", currency: "USD", paymentBucketId: null, balance: "120" },
      { id: "card", name: "Visa", type: "credit_card", currency: "ARS", paymentBucketId: "pay", balance: "-45000" },
    ],
    buckets: [
      { id: "groceries", name: "Comida", currency: "ARS", monthlyTarget: "80000", goalTarget: null, available: "30000", firm: "30000", isPaymentBucket: false },
      { id: "travel", name: "Viaje", currency: "USD", monthlyTarget: null, goalTarget: "500", available: "250", firm: "250", isPaymentBucket: false },
      { id: "over", name: "Imprevistos", currency: "ARS", monthlyTarget: null, goalTarget: null, available: "-1250", firm: "-1250", isPaymentBucket: false },
      { id: "pay", name: "Pago Visa", currency: "ARS", monthlyTarget: null, goalTarget: null, available: "10000", firm: "10000", isPaymentBucket: true },
    ],
    toAssign: [{ currency: "ARS", amount: "1000" }, { currency: "USD", amount: "20" }],
    reconciliation: [
      { currency: "ARS", isReconciled: false, realBalance: "180000", allocations: "170000", toAssign: "1000", unexplainedDifference: "9000" },
      { currency: "USD", isReconciled: true, realBalance: "120", allocations: "100", toAssign: "20", unexplainedDifference: "0" },
    ],
    fxRateUsdArs: "1000",
    netWorth: {
      netWorthArs: "135000", netWorthUsd: "135", assetsByCurrency: [{ currency: "ARS", amount: "180000" }, { currency: "USD", amount: "120" }],
      cardDebtByCurrency: [{ currency: "ARS", amount: "45000" }], netWorthByCurrency: [{ currency: "ARS", amount: "135000" }, { currency: "USD", amount: "120" }],
    },
    summary: {
      totals: [
        { currency: "ARS", real: "180000", debt: "-45000", toAssign: "1000", reconciliation: { currency: "ARS", isReconciled: false, realBalance: "180000", allocations: "170000", toAssign: "1000", unexplainedDifference: "9000" } },
        { currency: "USD", real: "120", debt: "0", toAssign: "20", reconciliation: { currency: "USD", isReconciled: true, realBalance: "120", allocations: "100", toAssign: "20", unexplainedDifference: "0" } },
      ],
      overspentBucketIds: ["over"],
      reconciliationIssues: [{ currency: "ARS", unexplainedDifference: "9000" }],
      recoveryTotals: [{ currency: "USD", total: "35", count: 2 }],
      recentMovements: [{ id: "move", type: "income", description: "Sueldo", occurredAt: "2026-10-18T12:00:00.000Z", currencyFrom: null, amountFrom: null, currencyTo: "ARS", amountTo: "50000" }],
    },
  } as Overview;
}

describe("dashboard summary modules", () => {
  it("renders all eight modules and keeps each currency nominal in money", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    expect([...document.querySelectorAll("[data-dashboard-module]")].map((node) => node.getAttribute("data-dashboard-module"))).toEqual(moduleIds);
    const money = screen.getByRole("region", { name: "Dinero por moneda" });
    expect(within(money).getByText(/Dinero real · ARS/)).toBeInTheDocument();
    expect(within(money).getByText(/Dinero real · USD/)).toBeInTheDocument();
    expect(within(money).getAllByText("Deuda de tarjetas")).toHaveLength(2);

    const arsMoneyCard = within(money).getByText(/Dinero real · ARS/).parentElement;
    expect(arsMoneyCard?.querySelector("p.tabular-nums")).toHaveClass("whitespace-nowrap");
    const arsToAssign = within(money).getAllByText("Para asignar")[0].parentElement?.querySelector("p.font-semibold");
    expect(arsToAssign).toHaveClass("whitespace-nowrap");
  });

  it("keeps account names and balances in a readable stacked hierarchy on narrow cards", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    const bankCard = document.querySelector<HTMLAnchorElement>(
      '[data-dashboard-module="accounts"] a[href="/accounts/bank"]',
    );
    expect(bankCard).toHaveClass("flex-col", "items-start");
    expect(bankCard?.firstElementChild).toHaveClass("min-w-0", "w-full");
    expect(bankCard?.lastElementChild).toHaveClass("whitespace-nowrap");
  });

  it("keeps money-card balances stacked independently of viewport breakpoints", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    const money = screen.getByRole("region", { name: "Dinero por moneda" });
    const cards = within(money).getAllByText(/Dinero real ·/).map((title) => title.closest("[data-slot='card']"));
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      const content = card?.querySelector("[data-slot='card-content']");
      expect(content).toHaveClass("grid-cols-1");
      expect(content?.className).not.toContain("min-[420px]:grid-cols-2");
    }
  });

  it("groups distribution bars by currency instead of comparing nominal ARS and USD", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    const distribution = screen.getByRole("region", { name: "Distribución de fondos" });
    expect(within(distribution).getByRole("group", { name: "ARS" })).toBeInTheDocument();
    expect(within(distribution).getByRole("group", { name: "USD" })).toBeInTheDocument();
    expect(within(distribution).queryByText("Pago Visa")).not.toBeInTheDocument();
  });

  it("keeps every negative-bucket and reconciliation detail actionable outside customization", () => {
    render(<DashboardContent data={overview()} preferences={{ ...preset("budget"), hidden: [...moduleIds] }} />);

    const integrity = screen.getByRole("region", { name: "Integridad financiera" });
    expect(within(integrity).getByRole("link", { name: /Imprevistos/ })).toHaveAttribute("href", "/buckets/over");
    expect(within(integrity).getByText(/Diferencia de reconciliación · ARS/)).toBeVisible();
    expect(within(integrity).getByText(/Faltan.*1\.250,00/)).toBeVisible();
    expect(screen.queryByText("Hay buckets que necesitan cobertura")).not.toBeInTheDocument();
    expect(within(integrity).getByText("2 detalles")).toBeVisible();
  });

  it("shows all card balances and payment reserve state without exposing its payment bucket as distribution", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    const cards = screen.getByRole("region", { name: "Tarjetas" });
    expect(within(cards).getByText("Visa")).toBeInTheDocument();
    expect(within(cards).getByText(/Disponible en reserva/)).toBeInTheDocument();
    expect(within(cards).getByText(/Deuda/)).toBeInTheDocument();
  });

  it("leaves reconciled detail available but collapsed while keeping issues visible", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    const healthy = screen.getByText("Reconciliación · USD").closest("details");
    const issue = screen.getByText("Reconciliación · ARS").closest("details");
    expect(healthy).toHaveProperty("open", false);
    expect(issue).toHaveProperty("open", true);
  });
});
