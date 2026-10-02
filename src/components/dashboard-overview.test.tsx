/**
 * @vitest-environment jsdom
 */
import React from "react";
Object.assign(globalThis, { React });
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { DashboardOverview } from "./dashboard-overview";
import { formatCurrency } from "@/lib/format";

const overviewQueryMock = vi.fn();
const movementListQueryMock = vi.fn();
const recoveryListQueryMock = vi.fn();

vi.mock("@/trpc/react", () => ({
  api: {
    useUtils: () => ({
      overview: { get: { invalidate: vi.fn() } },
      movement: { list: { invalidate: vi.fn() } },
      recovery: { list: { invalidate: vi.fn() } },
    }),
    overview: {
      get: {
        useQuery: (...args: unknown[]) => overviewQueryMock(...args),
      },
    },
    movement: {
      list: {
        useQuery: (...args: unknown[]) => movementListQueryMock(...args),
      },
    },
    recovery: {
      list: {
        useQuery: (...args: unknown[]) => recoveryListQueryMock(...args),
      },
    },
  },
}));

const mockOverviewData = {
  accounts: [
    { id: "acc-1", name: "Banco Galicia", type: "bank", currency: "ARS", balance: "100000" },
  ],
  buckets: [
    { id: "bkt-1", name: "Supermercado", currency: "ARS", available: "50000", isPaymentBucket: false },
  ],
  toAssign: [
    { currency: "ARS", amount: "50000" },
  ],
  reconciliation: [
    { currency: "ARS", isReconciled: true, realBalance: "100000", allocations: "50000", toAssign: "50000", unexplainedDifference: "0" },
  ],
  netWorth: {
    netWorthArs: "100000",
    netWorthUsd: null,
    assetsByCurrency: [{ currency: "ARS", amount: "100000" }],
    cardDebtByCurrency: [],
  },
  fxRateUsdArs: null,
};

describe("DashboardOverview - A recuperar attention amount (Issue #98 regression)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overviewQueryMock.mockReturnValue({
      data: mockOverviewData,
      isLoading: false,
      error: null,
    });
  });

  it("derives the 'A recuperar' attention amount exclusively from open recoveries (54801.466 ARS) and not from historical movement aRecuperar (194138.80 ARS)", () => {
    // Historical movements with aRecuperar totaling 194138.80 ARS (settled or partially settled in the past)
    movementListQueryMock.mockReturnValue({
      data: [
        {
          id: "mov-historical-1",
          type: "expense",
          description: "Gasto grupal histórico 1",
          occurredAt: "2026-08-01T12:00:00.000Z",
          currencyFrom: "ARS",
          currencyTo: null,
          amountFrom: "150000.00",
          amountTo: null,
          aRecuperar: "100000.00",
        },
        {
          id: "mov-historical-2",
          type: "expense",
          description: "Gasto grupal histórico 2",
          occurredAt: "2026-08-15T12:00:00.000Z",
          currencyFrom: "ARS",
          currencyTo: null,
          amountFrom: "120000.00",
          amountTo: null,
          aRecuperar: "94138.80",
        },
      ],
      isLoading: false,
    });

    // Open recoveries currently pending totaling 54801.466 ARS
    recoveryListQueryMock.mockReturnValue({
      data: [
        {
          id: "rec-open-1",
          userId: "user-1",
          movementId: "mov-historical-1",
          amount: "30000",
          currency: "ARS",
          status: "open",
          movement: {
            id: "mov-historical-1",
            description: "Gasto grupal histórico 1",
            sharedWith: "Juan",
            occurredAt: "2026-08-01T12:00:00.000Z",
          },
        },
        {
          id: "rec-open-2",
          userId: "user-1",
          movementId: "mov-historical-2",
          amount: "24801.466",
          currency: "ARS",
          status: "open",
          movement: {
            id: "mov-historical-2",
            description: "Gasto grupal histórico 2",
            sharedWith: "Ana",
            occurredAt: "2026-08-15T12:00:00.000Z",
          },
        },
      ],
      isLoading: false,
    });

    render(<DashboardOverview greeting="Nacho" userId="user-1" />);

    const expectedOpenFormatted = formatCurrency("54801.466", "ARS");
    const unexpectedHistoricalFormatted = formatCurrency("194138.80", "ARS");

    // Rendered card must show exactly the open total
    expect(screen.getByText("A recuperar · ARS")).toBeInTheDocument();
    expect(screen.getByText(expectedOpenFormatted)).toBeInTheDocument();
    expect(screen.queryByText(unexpectedHistoricalFormatted)).not.toBeInTheDocument();
  });

  it("hides the 'A recuperar' item when recoveries are empty even if historic movements have aRecuperar", () => {
    // Historical movements with aRecuperar totaling 194138.80 ARS
    movementListQueryMock.mockReturnValue({
      data: [
        {
          id: "mov-historical-1",
          type: "expense",
          description: "Gasto grupal histórico",
          occurredAt: "2026-08-01T12:00:00.000Z",
          currencyFrom: "ARS",
          currencyTo: null,
          amountFrom: "250000.00",
          amountTo: null,
          aRecuperar: "194138.80",
        },
      ],
      isLoading: false,
    });

    // All recoveries settled, open recoveries list is empty
    recoveryListQueryMock.mockReturnValue({
      data: [],
      isLoading: false,
    });

    render(<DashboardOverview greeting="Nacho" userId="user-1" />);

    // Item must be hidden
    expect(screen.queryByText(/A recuperar/i)).not.toBeInTheDocument();
  });
});
