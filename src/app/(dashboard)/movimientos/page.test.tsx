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
              { id: "acc-card-1", name: "Visa Santander", type: "credit_card", currency: "ARS" },
              { id: "acc-bank-1", name: "Banco Galicia", type: "bank", currency: "ARS" },
            ],
            buckets: [
              { id: "bkt-dinner", name: "Salidas", currency: "ARS", isPaymentBucket: false },
              { id: "bkt-visa-payment", name: "Pago Tarjeta", currency: "ARS", isPaymentBucket: true },
            ],
            fxRateUsdArs: "1300",
          },
        }),
      },
    },
    movement: {
      list: {
        useQuery: () => ({ data: [] }),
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
      list: { useQuery: () => ({ data: [{ id: "contact-cami", name: "Cami", balances: [] }] }) },
    },
    recovery: {
      list: {
        useQuery: () => ({ data: pendingRecoveries }),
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
    sessionStorage.clear();
    mutateAsyncMock.mockResolvedValue({});
  });

  it("retains the receipt key across retries and a remount", () => {
    pendingRecoveries = [{ id: "test-recovery", amount: "40", currency: "ARS", movement: { sharedWith: "Test contact", description: "Synthetic shared expense" } }];
    const view = render(<MovimientosPage />);
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "acc-bank-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    const first = recoveryMutateMock.mock.calls[0][0];
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    expect(recoveryMutateMock.mock.calls[1][0]).toEqual(first);
    view.unmount();
    render(<MovimientosPage />);
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "acc-bank-1" } });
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
      target: { value: "acc-card-1" },
    });

    // Select category bucket
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), {
      target: { value: "bkt-dinner" },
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

    // Submit form
    fireEvent.click(screen.getByRole("button", { name: /cargar movimiento/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "credit_expense",
        accountToId: "acc-card-1",
        bucketId: "bkt-dinner",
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
      target: { value: "acc-card-1" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), {
      target: { value: "bkt-dinner" },
    });

    fireEvent.click(screen.getByRole("button", { name: /cargar movimiento/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "credit_expense",
        accountToId: "acc-card-1",
        bucketId: "bkt-dinner",
        amountTo: "15000",
        bucketAmount: undefined,
        sharedWith: undefined,
      }),
    );
  });

  it("submits a contact-paid expense with a canonical contact ID and no account", async () => {
    render(<MovimientosPage dedicated />);
    fireEvent.click(screen.getByRole("button", { name: /pagó un contacto/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "50000" } });
    fireEvent.change(screen.getByLabelText(/contacto que pagó/i), { target: { value: "contact-cami" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría" }), { target: { value: "bkt-dinner" } });
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "30000" } });
    fireEvent.click(screen.getByRole("button", { name: /cargar movimiento/i }));

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    expect(mutateAsyncMock).toHaveBeenCalledWith(expect.objectContaining({
      type: "contact_expense", contactId: "contact-cami", bucketId: "bkt-dinner", amount: "50000", bucketAmount: "30000",
    }));
  });

  it("submits regular bank expense with bucketAmount and sharedWith when paying with bank account", async () => {
    render(<MovimientosPage dedicated />);

    fireEvent.change(screen.getByLabelText(/monto/i), {
      target: { value: "20000" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), {
      target: { value: "acc-bank-1" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Categoría (opcional)" }), {
      target: { value: "bkt-dinner" },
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

    fireEvent.click(screen.getByRole("button", { name: /cargar movimiento/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "expense",
        accountFromId: "acc-bank-1",
        bucketId: "bkt-dinner",
        amountFrom: "20000",
        bucketAmount: "8000",
        sharedWith: "Ana",
      }),
    );
  });
});

