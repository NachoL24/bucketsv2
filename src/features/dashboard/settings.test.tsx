/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { FeatureClient } from "@/features/shared/client";
import { DashboardSettings } from "./settings";
import { DashboardContent } from "./content";
import { preset, moduleIds } from "./preferences";
import { getOverview } from "@/server/services/overview";
const cachedPreferences = new Map<string, string>();
beforeEach(() => {
  cachedPreferences.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => cachedPreferences.get(key) ?? null,
      setItem: (key: string, value: string) => cachedPreferences.set(key, value),
      removeItem: (key: string) => cachedPreferences.delete(key),
      clear: () => cachedPreferences.clear(),
    },
  });
});
it("saves accessible ordering/visibility controls and isolates cached preferences by user", async () => {
  const get = vi.fn().mockResolvedValue(preset("budget"));
  const save = vi.fn().mockImplementation(async (v) => v);
  const client = {
    dashboardGet: get,
    dashboardSave: save,
  } as unknown as FeatureClient;
  const view = render(
    <DashboardSettings userId="a" client={client}>
      {(p) => (
        <output>
          {p.order.filter((id) => !p.hidden.includes(id)).join(",")}
        </output>
      )}
    </DashboardSettings>,
  );
  fireEvent.click(screen.getByText("Personalizar resumen"));
  expect(screen.getByRole("dialog", { name: "Personalizar resumen" })).toBeVisible();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Guardar resumen" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Subir Salud de buckets" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Actividad reciente" }));
  expect(screen.getByText("health,money,cards,activity,accounts,recoveries,distribution,worth")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Guardar resumen" }));
  await screen.findByText(/Preferencias guardadas para todos/);
  expect(save.mock.calls[0][0].order[0]).toBe("health");
  expect(save.mock.calls[0][0].hidden).toContain("activity");
  get.mockRejectedValue(new Error("offline"));
  view.rerender(
    <DashboardSettings key="b" userId="b" client={client}>
      {(p) => (
        <output>
          {p.order.filter((id) => !p.hidden.includes(id)).join(",")}
        </output>
      )}
    </DashboardSettings>,
  );
  fireEvent.click(screen.getByText("Personalizar resumen"));
  await screen.findByText(/Sin conexión/);
  expect(
    screen.queryByText(/Preferencias guardadas para todos/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("checkbox", { name: "Actividad reciente" }),
  ).toBeChecked();
});
it("keeps active integrity warnings visible even when every optional module is hidden", () => {
  const data = {
    accounts: [],
    buckets: [],
    toAssign: [],
    reconciliation: [],
    fxRateUsdArs: null,
    netWorth: {
      assetsByCurrency: [],
      cardDebtByCurrency: [],
      netWorthByCurrency: [],
      netWorthArs: null,
      netWorthUsd: null,
    },
    summary: {
      totals: [],
      overspentBucketIds: [],
      reconciliationIssues: [{ currency: "ARS", unexplainedDifference: "42" }],
      recoveryTotals: [],
      recentMovements: [],
    },
  } as unknown as Awaited<ReturnType<typeof getOverview>>;
  const view = render(
    <DashboardContent
      data={data}
      preferences={{ ...preset("budget"), hidden: [...moduleIds] }}
    />,
  );
  fireEvent.click(document.querySelector(".daily-notice > summary")!);
  fireEvent.click(screen.getByText("Integridad financiera"));
  expect(screen.getByText(/Diferencia de reconciliación/)).toBeVisible();
  expect(
    view.container.querySelectorAll("[data-dashboard-module]"),
  ).toHaveLength(0);
});

it("applies saved order to finance details and visibility to the daily activity block", async () => {
  const data = { accounts: [], buckets: [], toAssign: [], reconciliation: [], fxRateUsdArs: null, netWorth: {assetsByCurrency: [], cardDebtByCurrency: [], netWorthByCurrency: [], netWorthArs: null, netWorthUsd: null}, summary: {totals: [], overspentBucketIds: [], reconciliationIssues: [], recoveryTotals: [], recentMovements: []} } as unknown as Awaited<ReturnType<typeof getOverview>>;
  const save = vi.fn().mockImplementation(async value => value);
  const client = { dashboardGet: vi.fn().mockResolvedValue(preset("budget")), dashboardSave: save } as unknown as FeatureClient;
  render(<DashboardSettings userId="customization-proof" client={client}>{preferences => <DashboardContent data={data} preferences={preferences} />}</DashboardSettings>);
  expect(screen.getByRole("region", {name: "Actividad reciente"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Personalizar resumen"}));
  await waitFor(() => expect(screen.getByRole("button", {name: "Guardar resumen"})).toBeEnabled());
  expect(screen.getByText(/Las flechas ordenan los módulos de Más detalles/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Subir Dinero y presupuesto"}));
  fireEvent.click(screen.getByRole("checkbox", {name: "Actividad reciente"}));
  fireEvent.click(screen.getByRole("button", {name: "Guardar resumen"}));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole("region", {name: "Actividad reciente"})).not.toBeInTheDocument());
  expect([...document.querySelectorAll('[data-dashboard-module]')].map(el => el.getAttribute('data-dashboard-module'))).toEqual(['money','health','cards','accounts','recoveries','distribution','worth']);
  fireEvent.click(screen.getByRole("button", {name: "Cerrar"}));
  expect(screen.getByRole("region", {name: "Panorama patrimonial"})).toBeInTheDocument();
});
