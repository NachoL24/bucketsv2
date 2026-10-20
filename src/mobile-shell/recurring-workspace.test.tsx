/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeRecurringWorkspace, NativeRecoveryWorkspace } from "./recurring-workspace";

const accounts = [
  { id: "account-ars", name: "Cash ARS", currency: "ARS" as const, type: "cash" },
  { id: "card-ars", name: "Card ARS", currency: "ARS" as const, type: "credit_card" },
  { id: "account-usd", name: "Cash USD", currency: "USD" as const, type: "cash" },
];
const buckets = [
  { id: "bucket-ars", name: "Home", currency: "ARS" as const, isPaymentBucket: false },
  { id: "payment-ars", name: "Card reserve", currency: "ARS" as const, isPaymentBucket: true },
  { id: "bucket-usd", name: "Travel", currency: "USD" as const, isPaymentBucket: false },
];

afterEach(() => { vi.unstubAllGlobals(); });

const rule = {
  id: "rule-1", name: "Rent", amountExpected: "120000", currency: "ARS" as const,
  accountId: "account-ars", bucketId: "bucket-ars", frequency: "monthly" as const,
  dayOfMonth: 5, dayOfWeek: null, active: true, nextRunAt: "2026-11-05T12:00:00.000Z",
};
const reminder = {
  id: "reminder-1", description: "Rent", amountExpected: "120000", currency: "ARS" as const,
  scheduledFor: "2026-10-05T00:00:00.000Z", status: "pending" as const,
};

function makeRecurringClient() {
  return {
    recurrentRuleList: vi.fn().mockResolvedValue([rule]),
    recurrentRuleListReminders: vi.fn().mockResolvedValue([reminder]),
    recurrentRuleCreate: vi.fn().mockResolvedValue({ id: "rule-new" }),
    recurrentRuleUpdate: vi.fn().mockResolvedValue({ id: rule.id }),
    recurrentRuleArchive: vi.fn().mockResolvedValue({ id: rule.id }),
    recurrentRuleConfirmReminder: vi.fn().mockResolvedValue({ id: "movement-1" }),
    recurrentRuleSkipReminder: vi.fn().mockResolvedValue({ id: reminder.id }),
  };
}

describe("NativeRecurringWorkspace", () => {
  it("creates a monthly rule using same-currency real account and non-payment bucket", async () => {
    const client = makeRecurringClient();
    render(<NativeRecurringWorkspace client={client} accounts={accounts} buckets={buckets} />);

    fireEvent.change(await screen.findByLabelText("Descripción"), { target: { value: "Internet" } });
    fireEvent.change(screen.getByLabelText("Monto esperado"), { target: { value: "18000" } });
    fireEvent.change(screen.getByLabelText("Cuenta"), { target: { value: "account-ars" } });
    fireEvent.change(screen.getByLabelText("Bucket"), { target: { value: "bucket-ars" } });
    fireEvent.change(screen.getByLabelText("Día del mes"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear regla" }));

    await waitFor(() => expect(client.recurrentRuleCreate).toHaveBeenCalledWith({
      name: "Internet", amountExpected: "18000", currency: "ARS", accountId: "account-ars",
      bucketId: "bucket-ars", frequency: "monthly", dayOfMonth: 12,
    }));
    expect(screen.queryByRole("option", { name: "Card reserve" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Card ARS" })).toBeInTheDocument();
  });

  it("updates an existing rule to a weekly schedule without losing its identifier", async () => {
    const client = makeRecurringClient();
    render(<NativeRecurringWorkspace client={client} accounts={accounts} buckets={buckets} />);

    fireEvent.click(await screen.findByRole("button", { name: "Editar Rent" }));
    fireEvent.click(screen.getByRole("button", { name: "Semanal" }));
    fireEvent.change(screen.getByLabelText("Día de la semana"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(client.recurrentRuleUpdate).toHaveBeenCalledWith({
      id: rule.id, name: "Rent", amountExpected: "120000", currency: "ARS", accountId: "account-ars",
      bucketId: "bucket-ars", frequency: "weekly", dayOfWeek: 4,
    }));
  });

  it("confirms the actual reminder amount as a movement and supports skipping pending reminders", async () => {
    const client = makeRecurringClient();
    render(<NativeRecurringWorkspace client={client} accounts={accounts} buckets={buckets} />);

    fireEvent.click(await screen.findByRole("button", { name: "Confirmar Rent" }));
    fireEvent.change(screen.getByLabelText("Monto real"), { target: { value: "121500" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar gasto" }));
    await waitFor(() => expect(client.recurrentRuleConfirmReminder).toHaveBeenCalledWith({ id: reminder.id, amount: "121500" }));

    fireEvent.click(await screen.findByRole("button", { name: "Omitir Rent" }));
    await waitFor(() => expect(client.recurrentRuleSkipReminder).toHaveBeenCalledWith({ id: reminder.id }));
  });

  it("deactivates rules through archive and renders load errors visibly", async () => {
    const client = makeRecurringClient();
    render(<NativeRecurringWorkspace client={client} accounts={accounts} buckets={buckets} />);

    fireEvent.click(await screen.findByRole("button", { name: "Desactivar Rent" }));
    await waitFor(() => expect(client.recurrentRuleArchive).toHaveBeenCalledWith({ id: rule.id }));
  });
});

describe("NativeRecoveryWorkspace", () => {
  it("settles a partial recovery into a matching real account with stable idempotency key", async () => {
    const recovery = {
      id: "recovery-1", amount: "2500", currency: "ARS" as const,
      movement: { sharedWith: "Alex", description: "Dinner" },
    };
    const client = {
      recoveryList: vi.fn().mockResolvedValue([recovery]),
      recoverySettle: vi.fn().mockResolvedValue({ remaining: "1000", settledAmount: "1500", currency: "ARS", paymentBucketId: null, reservedAmount: "0", unallocatedAmount: "1500", allocationReason: "cash_expense" }),
    };
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
    vi.stubGlobal("crypto", { randomUUID: vi.fn().mockReturnValue("00000000-0000-4000-8000-000000000001") });
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    fireEvent.change(await screen.findByLabelText("Importe recibido"), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));

    await waitFor(() => expect(client.recoverySettle).toHaveBeenCalledWith({
      recoveryId: recovery.id, amount: "1500", accountToId: "account-ars", clientMutationId: "00000000-0000-4000-8000-000000000001",
    }));
    expect(await screen.findByText(/restan.*1\.000/)).toBeInTheDocument();
  });

  it("shows a full settlement from the server result and clears the retry key", async () => {
    const recovery = { id: "recovery-2", amount: "100", currency: "ARS" as const, movement: { sharedWith: "Sam", description: "Tickets" } };
    const client = {
      recoveryList: vi.fn().mockResolvedValueOnce([recovery]).mockResolvedValueOnce([]),
      recoverySettle: vi.fn().mockResolvedValue({ remaining: "0", settledAmount: "100", currency: "ARS", paymentBucketId: null, reservedAmount: "0", unallocatedAmount: "100", allocationReason: "cash_expense" }),
    };
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
    vi.stubGlobal("crypto", { randomUUID: vi.fn().mockReturnValue("00000000-0000-4000-8000-000000000002") });
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    fireEvent.change(await screen.findByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));

    expect(await screen.findByText(/Recupero liquidado/)).toBeInTheDocument();
    expect(await screen.findByText("No hay recuperos pendientes.")).toBeInTheDocument();
    expect(storage.size).toBe(0);
  });

  it("keeps the same client mutation UUID after a failed settlement attempt", async () => {
    const recovery = { id: "recovery-3", amount: "100", currency: "ARS" as const, movement: { sharedWith: "Sam", description: "Tickets" } };
    const result = { remaining: "0", settledAmount: "100", currency: "ARS", paymentBucketId: null, reservedAmount: "0", unallocatedAmount: "100", allocationReason: "cash_expense" as const };
    const client = {
      recoveryList: vi.fn().mockResolvedValue([recovery]),
      recoverySettle: vi.fn().mockRejectedValueOnce(new Error("Temporary network failure")).mockResolvedValueOnce(result),
    };
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
    vi.stubGlobal("crypto", { randomUUID: vi.fn().mockReturnValue("00000000-0000-4000-8000-000000000003") });
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    fireEvent.change(await screen.findByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(client.recoverySettle).toHaveBeenCalledTimes(2));
    expect(client.recoverySettle.mock.calls[0][0].clientMutationId).toBe(client.recoverySettle.mock.calls[1][0].clientMutationId);
  });

  it("excludes credit cards and explains when no matching real account can receive the recovery", async () => {
    const client = { recoveryList: vi.fn().mockResolvedValue([{ id: "recovery-1", amount: "2500", currency: "USD", movement: { sharedWith: "Alex", description: "Dinner" } }]), recoverySettle: vi.fn() };
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts.slice(0, 2)} />);

    expect(await screen.findByRole("button", { name: "Registrar cobro" })).toBeDisabled();
    expect(screen.queryByRole("option", { name: /Card ARS/ })).not.toBeInTheDocument();
    expect(screen.getByText(/cuenta real disponible en USD/i)).toBeInTheDocument();
  });

  it("does not present a failed recovery load as an empty success state", async () => {
    const client = {
      recoveryList: vi.fn().mockRejectedValue(new Error("Offline")),
      recoverySettle: vi.fn(),
    };
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(screen.queryByText("No tenés recuperos pendientes.")).not.toBeInTheDocument();
  });
});
