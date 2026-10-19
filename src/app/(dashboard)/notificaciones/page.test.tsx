/**
 * @vitest-environment jsdom
 */
import React from "react";
Object.assign(globalThis, { React });
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { type NotificationCandidate } from "@/lib/offline/notifications";

const { mutateAsyncMock, listActionableMock, updateStatusMock, enqueueMock } = vi.hoisted(() => ({
  mutateAsyncMock: vi.fn(),
  listActionableMock: vi.fn(),
  updateStatusMock: vi.fn(),
  enqueueMock: vi.fn(),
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

vi.mock("@/lib/offline/outbox", () => ({
  IndexedDbOutboxRepository: class {
    enqueue = enqueueMock;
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
    info: vi.fn(),
  },
}));

import { NativeNotificationsPage } from "@/features/notifications/native-page";
import type { FeatureClient } from "@/features/shared/client";
import { NotificacionesPage } from "@/features/notifications/web-page";
import { toast } from "sonner";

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
    enqueueMock.mockResolvedValue(undefined);
  });

  afterEach(() => vi.restoreAllMocks());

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

  it("keeps a notification reviewable when movement creation fails", async () => {
    mutateAsyncMock.mockRejectedValueOnce(new Error("Synthetic network error"));
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Synthetic network error"));
    expect(updateStatusMock).not.toHaveBeenCalled();
    expect(screen.getByText(mockCandidate.rawText!)).toBeInTheDocument();
    expect(mutateAsyncMock.mock.calls[0]?.[0]).not.toHaveProperty("rawText");
  });

  it("does not report success if local cleanup fails", async () => {
    updateStatusMock.mockRejectedValueOnce(new Error("Synthetic storage error"));
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Synthetic storage error"));
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /confirmar movimiento/i })).toBeInTheDocument();
  });

  it("discards a notification through the same retention boundary without creating a movement", async () => {
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    listActionableMock.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /ignorar/i }));
    await waitFor(() => expect(updateStatusMock).toHaveBeenCalledWith("notif-1", "ignored"));
    await waitFor(() => expect(screen.queryByText(mockCandidate.rawText!)).not.toBeInTheDocument());
    expect(mutateAsyncMock).not.toHaveBeenCalled();
  });

  it("keeps the notification visible if ignoring fails", async () => {
    updateStatusMock.mockRejectedValueOnce(new Error("Synthetic storage error"));
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /ignorar/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No se pudo actualizar la notificación"));
    expect(screen.getByText(mockCandidate.rawText!)).toBeInTheDocument();
    expect(mutateAsyncMock).not.toHaveBeenCalled();
  });

  it.each([true, false])("confirms offline only after durable enqueue (success=%s)", async (success) => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    if (!success) enqueueMock.mockRejectedValueOnce(new Error("Synthetic outbox failure"));
    render(<NotificacionesPage ownerUserId="notification-test-user" />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    if (success) {
      await waitFor(() => expect(updateStatusMock).toHaveBeenCalledWith("notif-1", "confirmed"));
      expect(enqueueMock.mock.invocationCallOrder[0]).toBeLessThan(updateStatusMock.mock.invocationCallOrder[0]);
    } else {
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Synthetic outbox failure"));
      expect(updateStatusMock).not.toHaveBeenCalled();
      expect(screen.getByText(mockCandidate.rawText!)).toBeInTheDocument();
    }
    expect(enqueueMock.mock.calls[0]?.[0].payload).not.toHaveProperty("rawText");
    expect(mutateAsyncMock).not.toHaveBeenCalled();
  });

  it("does not queue or confirm an offline notification without an authenticated owner id", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<NotificacionesPage />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), {
      target: { value: "acc-card-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/autenticad/i)));
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(updateStatusMock).not.toHaveBeenCalledWith("notif-1", "confirmed");
  });

  it("keeps native offline candidates actionable until online confirmation", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const client = { notificationContext: vi.fn().mockResolvedValue({ accounts: [{ id: "cash", name: "Synthetic cash", type: "cash", currency: "ARS" }], buckets: [] }), notificationConfirm: mutateAsyncMock } as unknown as FeatureClient;
    render(<NativeNotificationsPage userId="synthetic-user" client={client} />);
    await screen.findByText("Restaurante");
    fireEvent.click(screen.getByRole("button", { name: /completar movimiento/i }));
    await screen.findByRole("option", { name: /Synthetic cash/ });
    fireEvent.change(screen.getByLabelText(/cuenta \/ tarjeta/i), { target: { value: "cash" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmar movimiento/i }));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("notificación sigue guardada")));
    expect(updateStatusMock).not.toHaveBeenCalled(); expect(enqueueMock).not.toHaveBeenCalled(); expect(mutateAsyncMock).not.toHaveBeenCalled();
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
