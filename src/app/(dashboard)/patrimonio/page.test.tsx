/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WealthPage from "./page";

const { query, create, archive } = vi.hoisted(() => ({ query: vi.fn(), create: vi.fn(), archive: vi.fn() }));
vi.mock("@/trpc/react", () => ({
  api: {
    useUtils: () => ({ wealth: { get: { invalidate: vi.fn() } } }),
    wealth: {
      get: { useQuery: query },
      create: { useMutation: () => ({ mutate: create, isPending: false }) },
      update: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      archive: { useMutation: () => ({ mutate: archive, isPending: false, reset: vi.fn() }) },
    },
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const asset = {
  id: "asset-1", name: "Synthetic equipment", currency: "ARS", resaleValue: "100",
  valuedOn: "2026-01-02", debtKind: "already_recorded", debtAmount: null, debtAsOf: null, note: null,
};
function showPage(assets: unknown[] = [], mixed = false) {
  query.mockReturnValue({ isLoading: false, data: {
    assets, rows: [], fxRateUsdArs: null, totalArs: mixed ? null : "100", totalUsd: null,
  } });
  render(<WealthPage />);
}

describe("Patrimonio web", () => {
  it("keeps native totals readable without inventing an FX quote and explains an empty inventory", () => {
    showPage([], true);
    expect(screen.getByRole("heading", { name: "Patrimonio" })).toBeInTheDocument();
    expect(screen.getByText(/configurá una referencia/i)).toBeInTheDocument();
    expect(screen.getByText(/todavía no agregaste bienes/i)).toBeInTheDocument();
  });

  it("can enter an external liability with its own date and decimal comma", () => {
    showPage();
    fireEvent.click(screen.getByRole("button", { name: "Agregar bien" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Synthetic equipment" } });
    fireEvent.change(screen.getByLabelText("Valor de reventa"), { target: { value: "100,50" } });
    fireEvent.change(screen.getByLabelText("Fecha de tasación"), { target: { value: "2026-01-02" } });
    fireEvent.change(screen.getByLabelText("Deuda asociada"), { target: { value: "external" } });
    fireEvent.change(screen.getByLabelText("Saldo para cancelar (ARS)"), { target: { value: "125,75" } });
    fireEvent.change(screen.getByLabelText("Fecha del saldo"), { target: { value: "2026-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar bien" }));
    expect(create).toHaveBeenCalledWith({
      name: "Synthetic equipment", currency: "ARS", resaleValue: "100.50", valuedOn: "2026-01-02",
      debtKind: "external", debtAmount: "125.75", debtAsOf: "2026-01-01", note: "",
    });
  });

  it("explains existing debt and requires separate confirmation before retiring a good", () => {
    showPage([asset]);
    expect(screen.getByText(/deuda ya incluida/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retirar Synthetic equipment" }));
    expect(archive).not.toHaveBeenCalled();
    expect(screen.getByText(/no registra una venta/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retirar bien" }));
    expect(archive).toHaveBeenCalledWith({ id: asset.id });
  });
});
