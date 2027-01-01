/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
      netWorthArs: "300000", netWorthUsd: "300", assetsByCurrency: [{ currency: "ARS", amount: "180000" }, { currency: "USD", amount: "120" }],
      cardDebtByCurrency: [{ currency: "ARS", amount: "45000" }],
      contactCreditByCurrency: [{ currency: "ARS", amount: "15000" }, { currency: "USD", amount: "0" }],
      contactDebtByCurrency: [{ currency: "ARS", amount: "5000" }, { currency: "USD", amount: "0" }],
      legacyRecoveryByCurrency: [{ currency: "ARS", amount: "0" }, { currency: "USD", amount: "35" }],
      netWorthByCurrency: [{ currency: "ARS", amount: "145000" }, { currency: "USD", amount: "155" }],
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

describe("Inicio: plata en cuentas y patrimonio", () => {
  const position = { currency: "ARS", ledgerNet: "145000", pendingInstallments: "20000", financialNet: "125000", goods: "500000", externalDebt: "50000", goodsNet: "450000", net: "575000" } as const;
  const data = { ...overview(), balanceSheet: { accountsArs: "300000", accountsByCurrency: [{ currency: "ARS", amount: "180000" }, { currency: "USD", amount: "120" }], totalArs: "730000", totalUsd: "730", rows: [position] } };
  it("shows both totals independently, ahead of the fold and not as spending money", () => {
    render(<DashboardContent data={data} preferences={preset("budget")} />);
    const cards = screen.getByRole("region", { name: "Cuentas y patrimonio" });
    expect(within(cards).getByText(/300\.000/)).toBeInTheDocument();
    expect(within(cards).getByText(/730\.000/)).toBeInTheDocument();
    expect(within(cards).getByText(/No es plata libre/)).toBeInTheDocument();
    expect(within(cards).getByRole("link", { name: "Ver patrimonio" })).toHaveAttribute("href", "/patrimonio");
    expect(cards.compareDocumentPosition(screen.getByRole("region", { name: "Actividad reciente" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("keeps native amounts without a quote and avoids a dead Android route", () => {
    render(<DashboardContent data={{ ...data, balanceSheet: { ...data.balanceSheet, accountsArs: null, totalArs: null, totalUsd: null } }} preferences={preset("budget")} wealthPage={false} />);
    const cards = screen.getByRole("region", { name: "Cuentas y patrimonio" });
    expect(within(cards).getAllByText("Sin equivalente en pesos")).toHaveLength(2);
    expect(within(cards).getByText(/ARS 180\.000.*USD 120/)).toBeInTheDocument();
    expect(within(cards).queryByRole("link", { name: "Ver patrimonio" })).not.toBeInTheDocument();
  });
});

describe("dashboard summary modules", () => {
  it("previews three movements without changing the source history", () => {
    const data = overview();
    const summary = data.summary!;
    summary.recentMovements = ["Café", "Taxi", "Honorarios", "Luz"].map(description => ({
      ...summary.recentMovements[0]!, description, id: description,
    }));
    render(<DashboardContent data={data} preferences={preset("budget")} />);
    const activity = within(screen.getByRole("region", { name: "Actividad reciente" }));
    for (const label of ["Café", "Taxi", "Honorarios"]) expect(activity.getByText(label)).toBeVisible();
    expect(activity.queryByText("Luz")).not.toBeInTheDocument();
    expect(activity.getByRole("link", { name: "Ver historial" })).toHaveAttribute("href", "/historial");
    expect(summary.recentMovements).toHaveLength(4);
  });

  it("keeps a foreign goal visible alongside peso envelopes without mixing payment reserves", () => {
    const data = overview();
    const [groceries, travel, over, payment] = data.buckets;
    data.buckets = [payment!, groceries!, over!, { ...groceries!, id: "3" }, { ...groceries!, id: "4" }, travel!];
    render(<DashboardContent data={data} preferences={preset("budget")} />);
    const preview = within(screen.getByRole("region", { name: "Tus sobres" }));
    expect(preview.queryByText("Pago Visa")).not.toBeInTheDocument();
    expect(preview.getByRole("link", { name: /Viaje.*\$ 250\.000,00.*50%/ })).toHaveAttribute("href", "/buckets/travel");
    expect(preview.getByRole("link", { name: "Ver sobres" })).toHaveAttribute("href", "/buckets");
    expect(preview.getAllByRole("link")).toHaveLength(5);
  });

  it("keeps complete inclusive wealth secondary to reconciliation even when optional modules are hidden", () => {
    render(
      <DashboardContent
        data={overview()}
        preferences={{ ...preset("budget"), hidden: [...moduleIds] }}
      />,
    );

    const wealth = screen.getByRole("region", { name: "Patrimonio total" });
    expect(wealth).toBeInTheDocument();
    expect(within(wealth).getByText(/Equivalente total en ARS/)).toBeInTheDocument();
    expect(within(wealth).getByText(/Equivalente total en USD/)).toBeInTheDocument();
    expect(within(wealth).getByText(/300\.000/)).toBeInTheDocument();
    expect(wealth.compareDocumentPosition(document.querySelector('[aria-label="Reconciliación"]')!))
      .toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(within(wealth).getByText(/145\.000,00/)).toBeInTheDocument();
    expect(within(wealth).getByText(/155,00/)).toBeInTheDocument();
  });

  it("links to the existing Buckets surface when no reference-rate editor callback is provided", () => {
    const data = overview();
    data.fxRateUsdArs = null;
    render(<DashboardContent data={data} preferences={preset("budget")} />);

    expect(screen.getByRole("link", { name: "Configurar cotización en Buckets" }))
      .toHaveAttribute("href", "/buckets");
  });

  it("saves a manually entered reference quote through the injected callback", async () => {
    const saveRate = vi.fn().mockResolvedValue(undefined);
    render(
      <DashboardContent
        data={overview()}
        preferences={preset("budget")}
        onEditFxRate={saveRate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Editar cotización" }));
    fireEvent.change(screen.getByLabelText("Dólar de referencia"), { target: { value: "1250" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cotización" }));

    await waitFor(() => expect(saveRate).toHaveBeenCalledWith("1250"));
  });

  it("renders all eight modules and keeps each currency nominal in money", () => {
    render(<DashboardContent data={overview()} preferences={preset("budget")} />);

    expect([...document.querySelectorAll("[data-dashboard-module]")].map((node) => node.getAttribute("data-dashboard-module"))).toEqual(preset("budget").order);
    const money = screen.getByRole("region", { name: "Dinero por moneda" });
    expect(within(money).getByText(/Dinero real · ARS/)).toBeInTheDocument();
    expect(within(money).getByText(/Dinero real · USD/)).toBeInTheDocument();
    expect(within(money).getAllByText("Deuda de tarjetas")).toHaveLength(2);

    const arsMoneyCard = within(money).getByText(/Dinero real · ARS/).parentElement;
    expect(arsMoneyCard?.querySelector("p.tabular-nums")).toHaveClass("whitespace-nowrap");
    expect(within(money).queryByText("Para asignar")).not.toBeInTheDocument();
  });

  it("shows only the authoritative ARS assignment and omits nominal fallbacks", () => {
    const { rerender } = render(<DashboardContent data={{ ...overview(), assignment: {
      status: "estimated", closeMonth: "2026-11", toAssignArs: "5000", totalSpendableArs: "7000",
      missingCoverageArs: "0", shortfallBeforeSpendingArs: "0", budgetBuckets: [], deductions: {
        protectedArs: "3000", postedCardDebtArs: "400", confirmedCardCoverageArs: "200",
        plannedInstallmentsArs: "0", extraCardReserveArs: "0", contactPayablesArs: "0", contactOffsetReleaseArs: "0",
      },
    } }} preferences={preset("budget")} />);
    let hero = screen.getByRole("region", { name: "Para asignar" });
    expect(within(hero).getByText("≈ $ 5.000,00")).toBeInTheDocument();
    expect(within(hero).queryByText(/USD 20/)).not.toBeInTheDocument();
    rerender(<DashboardContent data={{ ...overview(), assignment: { status: "missing_reference", closeMonth: "2026-11" } }} preferences={preset("budget")} />);
    hero = screen.getByRole("region", { name: "Para asignar" });
    expect(within(hero).getByText(/Cargá una cotización/)).toBeInTheDocument();
    expect(within(hero).queryByText(/ARS 1.000/)).not.toBeInTheDocument();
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

    fireEvent.click(document.querySelector(".daily-notice > summary")!);
    const integrity = screen.getByRole("region", { name: "Integridad financiera" });
    fireEvent.click(within(integrity).getByText("Integridad financiera"));
    expect(within(integrity).getByRole("link", { name: /Imprevistos/ })).toHaveAttribute("href", "/buckets/over");
    expect(within(integrity).getByText(/Diferencia de reconciliación · ARS/)).toBeVisible();
    expect(within(integrity).getByText(/Faltan.*1\.250,00/)).toBeVisible();
    expect(within(integrity).getByRole("link", { name: "Abrir cuentas" })).toHaveAttribute("href", "/cuentas");
    expect(screen.queryByText("Hay buckets que necesitan cobertura")).not.toBeInTheDocument();
    expect(within(integrity).getByText("2 detalles para revisar")).toBeVisible();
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

    fireEvent.click(document.querySelector(".daily-notice > summary")!);
    const integrity = screen.getByRole("region", { name: "Integridad financiera" });
    fireEvent.click(within(integrity).getByText("Integridad financiera"));
    const healthy = screen.getByText("Reconciliación · USD").closest("details");
    const issue = screen.getByText("Reconciliación · ARS").closest("details");
    expect(healthy).toHaveProperty("open", false);
    expect(issue).toHaveProperty("open", true);
  });
});
