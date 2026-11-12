/**
 * @vitest-environment jsdom
 */
import React from "react";
Object.assign(globalThis, { React });
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { MovimientosPage } from "@/components/movimientos-page";

const mutateAsyncMock = vi.fn();
const recoveryMutateMock = vi.fn();
let pendingRecoveries: Array<{ id: string; amount: string; currency: string; movement: { sharedWith: string; description: string } }> = [];
let recentMovements: Array<{ id: string; type: string; source: string; description: string; occurredAt: string }> = [];

function reviewAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
  expect(screen.getByRole("region", { name: /revisar movimiento/i })).toBeTruthy();
  expect(mutateAsyncMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /confirmar y registrar/i }));
}

vi.mock("@/trpc/react", () => ({
  api: {
    useUtils: () => ({
      overview: { get: { invalidate: vi.fn() } },
      movement: { list: { invalidate: vi.fn() } },
      recovery: { list: { invalidate: vi.fn() } },
    }),
    overview: {
      get: {
        useQuery: () => ({
          data: {
            accounts: [
              { id: "10000000-0000-4000-8000-000000000001", name: "Visa Santander", type: "credit_card", currency: "ARS" },
              { id: "10000000-0000-4000-8000-000000000002", name: "Banco Galicia", type: "bank", currency: "ARS" },
            ],
            buckets: [
              { id: "20000000-0000-4000-8000-000000000001", name: "Salidas", currency: "ARS", firm: "100", isPaymentBucket: false },
              { id: "20000000-0000-4000-8000-000000000002", name: "Pago Tarjeta", currency: "ARS", firm: "0", isPaymentBucket: true },
            ],
            fxRateUsdArs: "1300",
          },
        }),
      },
    },
    movement: {
      list: {
        useQuery: () => ({ data: recentMovements }),
      },
      create: {
        useMutation: () => ({
          mutate: mutateAsyncMock,
          mutateAsync: mutateAsyncMock,
          isPending: false,
        }),
      },
      delete: {
        useMutation: () => ({
          mutate: vi.fn(),
          isPending: false,
        }),
      },
    },
    contact: {
      list: { useQuery: () => ({ data: [{ id: "30000000-0000-4000-8000-000000000001", name: "Cami", balances: [] }] }) },
    },
    recovery: {
      cancel: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) },
      list: {
        useQuery: (input?: { status?: string }) => ({ data: input?.status === "cancelled" ? [] : pendingRecoveries }),
      },
      settle: {
        useMutation: () => ({
          mutate: recoveryMutateMock,
          isPending: false,
        }),
      },
    },
    recurrentRule: {
      list: {
        useQuery: () => ({ data: [] }),
      },
      listReminders: {
        useQuery: () => ({ data: [] }),
      },
    },
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("MovimientosPage form submission (Issue #98)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pendingRecoveries = [];
    recentMovements = [];
    sessionStorage.clear();
    mutateAsyncMock.mockResolvedValue({});
  });

  it("keeps the audited reserve release visible without offering deletion", () => {
    recentMovements = [{ id: "synthetic-release", type: "bucket_transfer", source: "payment_reserve_release", description: "Liberación de reserva de pago", occurredAt: "2026-10-19T12:00:00.000Z" }];
    render(<MovimientosPage />);
    expect(screen.getByText("Ajuste de reserva auditado · sin deshacer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Borrar" })).not.toBeInTheDocument();
  });

  it("retains the receipt key across retries and a remount", () => {
    pendingRecoveries = [{ id: "test-recovery", amount: "40", currency: "ARS", movement: { sharedWith: "Test contact", description: "Synthetic shared expense" } }];
    const view = render(<MovimientosPage />);
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "10000000-0000-4000-8000-000000000002" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    const first = recoveryMutateMock.mock.calls[0][0];
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    expect(recoveryMutateMock.mock.calls[1][0]).toEqual(first);
    view.unmount();
    render(<MovimientosPage />);
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "10000000-0000-4000-8000-000000000002" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    expect(recoveryMutateMock.mock.calls[2][0]).toEqual(first);
    expect(first.clientMutationId).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("retains both bucketAmount and sharedWith in credit_expense payload when paying with credit card and shared expense is checked", async () => {
    render(<MovimientosPage dedicated />);

    // Enter amount
    fireEvent.change(screen.getByLabelText(/monto/i), {
      target: { value: "30000" },
    });

    // Select Credit Card account as the payment account
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), {
      target: { value: "10000000-0000-4000-8000-000000000001" },
    });

    // Select category bucket
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), {
      target: { value: "20000000-0000-4000-8000-000000000001" },
    });

    // Check shared expense checkbox
    const sharedCheckbox = screen.getByRole("checkbox", {
      name: /es un gasto compartido/i,
    });
    fireEvent.click(sharedCheckbox);

    // Fill counterparty (sharedWith)
    fireEvent.change(screen.getByLabelText(/a recuperar de/i), {
      target: { value: "Diego" },
    });

    // Fill user's own share (bucketAmount)
    fireEvent.change(screen.getByLabelText(/mi parte/i), {
      target: { value: "12000" },
    });

    // Review the canonical command, then explicitly confirm before transport.
    reviewAndConfirm();

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "credit_expense",
        accountToId: "10000000-0000-4000-8000-000000000001",
        bucketId: "20000000-0000-4000-8000-000000000001",
        amountTo: "30000",
        bucketAmount: "12000",
        sharedWith: "Diego",
      }),
    );
  });

  it("submits ordinary credit_expense without shared fields when shared expense is unchecked", async () => {
    render(<MovimientosPage dedicated />);

    fireEvent.change(screen.getByLabelText(/monto/i), {
      target: { value: "15000" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), {
      target: { value: "10000000-0000-4000-8000-000000000001" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), {
      target: { value: "20000000-0000-4000-8000-000000000001" },
    });

    reviewAndConfirm();

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "credit_expense",
        accountToId: "10000000-0000-4000-8000-000000000001",
        bucketId: "20000000-0000-4000-8000-000000000001",
        amountTo: "15000",
      }),
    );
  });

  it("submits a contact-paid expense with a canonical contact ID and no account", async () => {
    render(<MovimientosPage dedicated />);
    fireEvent.click(screen.getByRole("button", { name: /pagó un contacto/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "50000" } });
    fireEvent.change(screen.getByLabelText(/contacto que pagó/i), { target: { value: "30000000-0000-4000-8000-000000000001" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), { target: { value: "20000000-0000-4000-8000-000000000001" } });
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "30000" } });
    fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
    expect(screen.getByRole("region", { name: /revisar movimiento/i }).textContent).toMatch(/deuda pendiente con el contacto/i);
    expect(mutateAsyncMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirmar y registrar/i }));

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    expect(mutateAsyncMock).toHaveBeenCalledWith(expect.objectContaining({
      type: "contact_expense", contactId: "30000000-0000-4000-8000-000000000001", bucketId: "20000000-0000-4000-8000-000000000001", amount: "50000", bucketAmount: "30000",
    }));
  });

  it("submits regular bank expense with bucketAmount and sharedWith when paying with bank account", async () => {
    render(<MovimientosPage dedicated />);

    fireEvent.change(screen.getByLabelText(/monto/i), {
      target: { value: "20000" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), {
      target: { value: "10000000-0000-4000-8000-000000000002" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría (opcional)" }), {
      target: { value: "20000000-0000-4000-8000-000000000001" },
    });

    const sharedCheckbox = screen.getByRole("checkbox", {
      name: /es un gasto compartido/i,
    });
    fireEvent.click(sharedCheckbox);

    fireEvent.change(screen.getByLabelText(/a recuperar de/i), {
      target: { value: "Ana" },
    });
    fireEvent.change(screen.getByLabelText(/mi parte/i), {
      target: { value: "8000" },
    });

    reviewAndConfirm();

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "expense",
        accountFromId: "10000000-0000-4000-8000-000000000002",
        bucketId: "20000000-0000-4000-8000-000000000001",
        amountFrom: "20000",
        bucketAmount: "8000",
        sharedWith: "Ana",
      }),
    );
  });
});

