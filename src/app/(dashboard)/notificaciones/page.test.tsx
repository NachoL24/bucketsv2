/**
 * @vitest-environment jsdom
 */
import React from "react";
Object.assign(globalThis, { React });
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { type NotificationCandidate } from "@/lib/offline/notifications";

const { mutateAsyncMock, listActionableMock, updateStatusMock } = vi.hoisted(() => ({
  mutateAsyncMock: vi.fn(),
  listActionableMock: vi.fn(),
  updateStatusMock: vi.fn(),
}));

vi.mock("@/lib/offline/submit", () => ({
  isCapacitorClient: () => true,
}));

vi.mock("@/lib/offline/notification-inbox-repository", () => ({
  IndexedDbNotificationInboxRepository: class {
    listActionable = listActionableMock;
    updateStatus = updateStatusMock;
  },
}));

vi.mock("@/trpc/react", () => ({
  api: {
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
          },
        }),
      },
    },
    movement: {
      create: {
        useMutation: () => ({
          mutateAsync: mutateAsyncMock,
          isPending: false,
        }),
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

import NotificacionesPage from "./page";

const mockCandidate: NotificationCandidate = {
  id: "notif-1",
  source: "Google Pay",
  sources: ["Google Pay"],
  amount: "30000",
  currency: "ARS",
  occurredAt: "2026-09-14T12:00:00.000Z",
  rawText: "Pago por $30.000 en Restaurante",
  merchant: "Restaurante",
  status: "needs_review",
};

describe("NotificacionesPage shared expense review (Issue #98)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listActionableMock.mockResolvedValue([mockCandidate]);
    mutateAsyncMock.mockResolvedValue({});
    updateStatusMock.mockResolvedValue(undefined);
  });

  it("assert confirming a credit-card payment with shared checked sends sharedWith and bucketAmount", async () => {
    render(<NotificacionesPage />);

    await waitFor(() => {
      expect(screen.getByText("Restaurante")).toBeInTheDocument();
    });

    // Start reviewing candidate
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));

    // Select Credit Card account
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });

    // Select bucket category
    fireEvent.change(screen.getByLabelText(/bucket \/ categoría/i), {
      target: { value: "bkt-dinner" },
    });

    // Check shared expense checkbox
    const sharedCheckbox = screen.getByRole("checkbox", {
      name: /es un gasto compartido/i,
    });
    expect(sharedCheckbox).toBeInTheDocument();
    fireEvent.click(sharedCheckbox);

    // Enter counterparty and user's share
    const sharedWithInput = screen.getByLabelText(/a recuperar de/i);
    const myShareInput = screen.getByLabelText(/mi parte/i);

    fireEvent.change(sharedWithInput, { target: { value: "Diego" } });
    fireEvent.change(myShareInput, { target: { value: "12000" } });

    // Confirm review
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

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
    expect(updateStatusMock).toHaveBeenCalledWith("notif-1", "confirmed");
  });

  it("confirms credit-card payment without shared fields when shared expense is unchecked", async () => {
    render(<NotificacionesPage />);

    await waitFor(() => {
      expect(screen.getByText("Restaurante")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));

    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });

    fireEvent.change(screen.getByLabelText(/bucket \/ categoría/i), {
      target: { value: "bkt-dinner" },
    });

    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });

    expect(mutateAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "credit_expense",
        accountToId: "acc-card-1",
        bucketId: "bkt-dinner",
        amountTo: "30000",
        bucketAmount: undefined,
        sharedWith: undefined,
      }),
    );
  });

  it("confirms a card payment using the detected amount", async () => {
    render(<NotificacionesPage />);

    await waitFor(() => expect(screen.getByText("Restaurante")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.change(screen.getByLabelText(/tipo de movimiento/i), {
      target: { value: "credit_payment" },
    });
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-bank-1" },
    });
    fireEvent.change(screen.getByLabelText(/^tarjeta$/i), {
      target: { value: "acc-card-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    expect(mutateAsyncMock).toHaveBeenCalledWith(expect.objectContaining({
      type: "credit_payment",
      accountFromId: "acc-bank-1",
      accountToId: "acc-card-1",
      amount: "30000",
    }));
    expect(mutateAsyncMock.mock.calls[0]?.[0]).not.toHaveProperty("amountFrom");
    expect(updateStatusMock).toHaveBeenCalledWith("notif-1", "confirmed");
  });

  it("requires manual amount and currency for an ambiguous parsed candidate", async () => {
    listActionableMock.mockResolvedValue([{ ...mockCandidate, amount: "", currency: null, confidence: "low" }]);
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    expect(screen.getByText(/Revisá los datos detectados/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    expect(mutateAsyncMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Moneda"), { target: { value: "ARS" } });
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), { target: { value: "acc-card-1" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    expect(mutateAsyncMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Importe"), { target: { value: "1234.56" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledWith(expect.objectContaining({ amountTo: "1234.56", accountToId: "acc-card-1" })));
  });

  it("does not show shared inputs for non-expense movement types", async () => {
    render(<NotificacionesPage />);

    await waitFor(() => {
      expect(screen.getByText("Restaurante")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));

    // Switch to income
    fireEvent.change(screen.getByLabelText(/tipo de movimiento/i), {
      target: { value: "income" },
    });

    expect(screen.queryByRole("checkbox", { name: /es un gasto compartido/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/a recuperar de/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/mi parte/i)).not.toBeInTheDocument();
  });

  it("requires both sharedWith and myShare when shared expense is checked", async () => {
    render(<NotificacionesPage />);

    await waitFor(() => {
      expect(screen.getByText("Restaurante")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));

    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });

    fireEvent.change(screen.getByLabelText(/bucket \/ categoría/i), {
      target: { value: "bkt-dinner" },
    });

    const sharedCheckbox = screen.getByRole("checkbox", {
      name: /es un gasto compartido/i,
    });
    fireEvent.click(sharedCheckbox);

    // Try confirming with empty sharedWith and myShare
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    expect(mutateAsyncMock).not.toHaveBeenCalled();

    // Fill only sharedWith
    fireEvent.change(screen.getByLabelText(/a recuperar de/i), { target: { value: "Diego" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    expect(mutateAsyncMock).not.toHaveBeenCalled();

    // Fill myShare as well
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "10000" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });
  });
});
