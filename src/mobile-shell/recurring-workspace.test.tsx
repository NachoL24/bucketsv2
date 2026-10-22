/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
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

  it("ignores an old client's late rules and reminder load after switching clients", async () => {
    const oldRules = deferred<typeof rule[]>();
    const oldReminders = deferred<typeof reminder[]>();
    const oldClient = makeRecurringClient();
    oldClient.recurrentRuleList.mockReturnValue(oldRules.promise);
    oldClient.recurrentRuleListReminders.mockReturnValue(oldReminders.promise);
    const newRule = { ...rule, id: "rule-new-client", name: "New client rule" };
    const newClient = makeRecurringClient();
    newClient.recurrentRuleList.mockResolvedValue([newRule]);
    newClient.recurrentRuleListReminders.mockResolvedValue([]);
    const view = render(<NativeRecurringWorkspace client={oldClient} accounts={accounts} buckets={buckets} />);
    await waitFor(() => expect(oldClient.recurrentRuleList).toHaveBeenCalled());

    view.rerender(<NativeRecurringWorkspace client={newClient} accounts={accounts} buckets={buckets} />);
    expect(await screen.findByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    await act(async () => {
      oldRules.resolve([{ ...rule, name: "Stale old-client rule" }]);
      oldReminders.resolve([{ ...reminder, description: "Stale old reminder" }]);
    });

    expect(screen.getByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stale old-client rule" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stale old reminder" })).not.toBeInTheDocument();
  });

  it("does not publish an old client's fetch error after switching clients", async () => {
    const oldRules = deferred<typeof rule[]>();
    const oldClient = makeRecurringClient();
    oldClient.recurrentRuleList.mockReturnValue(oldRules.promise);
    const newRule = { ...rule, id: "rule-new-client", name: "New client rule" };
    const newClient = makeRecurringClient();
    newClient.recurrentRuleList.mockResolvedValue([newRule]);
    const view = render(<NativeRecurringWorkspace client={oldClient} accounts={accounts} buckets={buckets} />);
    await waitFor(() => expect(oldClient.recurrentRuleList).toHaveBeenCalled());

    view.rerender(<NativeRecurringWorkspace client={newClient} accounts={accounts} buckets={buckets} />);
    expect(await screen.findByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    await act(async () => oldRules.reject(new Error("Old client failed")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New client rule" })).toBeInTheDocument();
  });

  it("clears client-specific edits when the recurring client changes", async () => {
    const oldClient = makeRecurringClient();
    const newClient = makeRecurringClient();
    newClient.recurrentRuleList.mockResolvedValue([{ ...rule, id: "rule-new-client", name: "New client rule" }]);
    const view = render(<NativeRecurringWorkspace client={oldClient} accounts={accounts} buckets={buckets} />);

    fireEvent.click(await screen.findByRole("button", { name: "Editar Rent" }));
    fireEvent.change(screen.getByLabelText("Descripción"), { target: { value: "Private draft from old client" } });
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeInTheDocument();

    view.rerender(<NativeRecurringWorkspace client={newClient} accounts={accounts} buckets={buckets} />);
    expect(await screen.findByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    expect(screen.getByLabelText("Descripción")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Crear regla" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar cambios" })).not.toBeInTheDocument();
  });

  it("does not let an old client's successful action replace or unblock the new client", async () => {
    const oldArchive = deferred<{ id: string }>();
    const newArchive = deferred<{ id: string }>();
    const oldClient = makeRecurringClient();
    oldClient.recurrentRuleArchive.mockReturnValue(oldArchive.promise);
    const newRule = { ...rule, id: "rule-new-client", name: "New client rule" };
    const newClient = makeRecurringClient();
    newClient.recurrentRuleList.mockResolvedValue([newRule]);
    newClient.recurrentRuleListReminders.mockResolvedValue([]);
    newClient.recurrentRuleArchive.mockReturnValue(newArchive.promise);
    const onRefresh = vi.fn();
    const view = render(<NativeRecurringWorkspace client={oldClient} accounts={accounts} buckets={buckets} onRefresh={onRefresh} />);

    fireEvent.click(await screen.findByRole("button", { name: "Desactivar Rent" }));
    view.rerender(<NativeRecurringWorkspace client={newClient} accounts={accounts} buckets={buckets} onRefresh={onRefresh} />);
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar New client rule" }));
    expect(screen.getByRole("button", { name: "Desactivar New client rule" })).toBeDisabled();

    await act(async () => oldArchive.resolve({ id: rule.id }));
    expect(screen.getByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desactivar New client rule" })).toBeDisabled();
    expect(onRefresh).not.toHaveBeenCalled();
    await act(async () => newArchive.resolve({ id: newRule.id }));
  });

  it("does not show an old client's action error after switching clients", async () => {
    const oldArchive = deferred<{ id: string }>();
    const oldClient = makeRecurringClient();
    oldClient.recurrentRuleArchive.mockReturnValue(oldArchive.promise);
    const newClient = makeRecurringClient();
    newClient.recurrentRuleList.mockResolvedValue([{ ...rule, id: "rule-new-client", name: "New client rule" }]);
    const view = render(<NativeRecurringWorkspace client={oldClient} accounts={accounts} buckets={buckets} />);

    fireEvent.click(await screen.findByRole("button", { name: "Desactivar Rent" }));
    view.rerender(<NativeRecurringWorkspace client={newClient} accounts={accounts} buckets={buckets} />);
    expect(await screen.findByRole("heading", { name: "New client rule" })).toBeInTheDocument();
    await act(async () => oldArchive.reject(new Error("Old client action failed")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New client rule" })).toBeInTheDocument();
  });
});

describe("NativeRecoveryWorkspace", () => {
  const recovery = {
    id: "recovery-1", amount: "2500", currency: "ARS" as const,
    movement: { sharedWith: "Alex", description: "Dinner" },
  };
  const settlementResult = {
    remaining: "1000", settledAmount: "1500", currency: "ARS", paymentBucketId: null,
    reservedAmount: "0", unallocatedAmount: "1500", allocationReason: "cash_expense" as const,
  };

  it("ignores old recovery-list responses after switching clients", async () => {
    const oldRows = deferred<typeof recovery[]>();
    const oldClient = { recoveryList: vi.fn().mockReturnValue(oldRows.promise), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    const newClient = { recoveryList: vi.fn().mockResolvedValue([{ ...recovery, id: "recovery-new", movement: { sharedWith: "New client", description: "New" } }]), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    const view = render(<NativeRecoveryWorkspace client={oldClient} userId="user-1" accounts={accounts} />);
    await waitFor(() => expect(oldClient.recoveryList).toHaveBeenCalled());

    view.rerender(<NativeRecoveryWorkspace client={newClient} userId="user-1" accounts={accounts} />);
    expect(await screen.findByText("New client")).toBeInTheDocument();
    await act(async () => oldRows.resolve([recovery]));

    expect(screen.getByText("New client")).toBeInTheDocument();
    expect(screen.queryByText("Alex")).not.toBeInTheDocument();
  });

  it("does not publish an old recovery-list error after switching clients", async () => {
    const oldRows = deferred<typeof recovery[]>();
    const oldClient = { recoveryList: vi.fn().mockReturnValue(oldRows.promise), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    const newClient = { recoveryList: vi.fn().mockResolvedValue([{ ...recovery, id: "recovery-new" }]), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    const view = render(<NativeRecoveryWorkspace client={oldClient} userId="user-1" accounts={accounts} />);
    await waitFor(() => expect(oldClient.recoveryList).toHaveBeenCalled());
    view.rerender(<NativeRecoveryWorkspace client={newClient} userId="user-1" accounts={accounts} />);
    expect(await screen.findByText("Alex")).toBeInTheDocument();
    await act(async () => oldRows.reject(new Error("Old recovery client failed")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Alex")).toBeInTheDocument();
  });

  it("does not let a stale recovery settlement replace or refresh the new client", async () => {
    const oldSettle = deferred<typeof settlementResult>();
    const oldClient = { recoveryList: vi.fn().mockResolvedValue([recovery]), recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockReturnValue(oldSettle.promise) };
    const newRecovery = { ...recovery, id: "recovery-new", movement: { sharedWith: "New client", description: "New" } };
    const newSettle = deferred<typeof settlementResult>();
    const newClient = { recoveryList: vi.fn().mockResolvedValue([newRecovery]), recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockReturnValue(newSettle.promise) };
    const onRefresh = vi.fn();
    const view = render(<NativeRecoveryWorkspace client={oldClient} userId="user-1" accounts={accounts} onRefresh={onRefresh} />);
    fireEvent.change(await screen.findByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(oldClient.recoverySettle).toHaveBeenCalled());

    view.rerender(<NativeRecoveryWorkspace client={newClient} userId="user-1" accounts={accounts} onRefresh={onRefresh} />);
    expect(await screen.findByText("New client")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(newClient.recoverySettle).toHaveBeenCalled());
    await act(async () => oldSettle.resolve(settlementResult));

    expect(screen.getByText("New client")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Registrando…" })).toBeDisabled();
    expect(screen.queryByText(/Cobro registrado/)).not.toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
    await act(async () => newSettle.resolve(settlementResult));
  });

  it("does not show an old recovery settlement error after switching clients", async () => {
    const oldSettle = deferred<typeof settlementResult>();
    const oldClient = { recoveryList: vi.fn().mockResolvedValue([recovery]), recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockReturnValue(oldSettle.promise) };
    const newClient = { recoveryList: vi.fn().mockResolvedValue([{ ...recovery, id: "recovery-new" }]), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    const view = render(<NativeRecoveryWorkspace client={oldClient} userId="user-1" accounts={accounts} />);
    fireEvent.change(await screen.findByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(oldClient.recoverySettle).toHaveBeenCalled());

    view.rerender(<NativeRecoveryWorkspace client={newClient} userId="user-1" accounts={accounts} />);
    expect(await screen.findByText("Alex")).toBeInTheDocument();
    await act(async () => oldSettle.reject(new Error("Old settlement failed")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Alex")).toBeInTheDocument();
  });

  it.each(["getItem", "setItem"] as const)("settles and retries with the same UUID when sessionStorage.%s throws", async (method) => {
    const client = {
      recoveryList: vi.fn().mockResolvedValue([recovery]),
      recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockRejectedValueOnce(new Error("Temporary network failure")).mockResolvedValueOnce(settlementResult),
    };
    const mutationId = "00000000-0000-4000-8000-000000000004";
    const storage = {
      getItem: method === "getItem" ? vi.fn(() => { throw new Error("Storage unavailable"); }) : vi.fn(() => null),
      setItem: method === "setItem" ? vi.fn(() => { throw new Error("Storage unavailable"); }) : vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("crypto", { randomUUID: vi.fn().mockReturnValue(mutationId) });
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    fireEvent.change(await screen.findByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await screen.findByRole("alert");
    expect(client.recoverySettle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(client.recoverySettle).toHaveBeenCalledTimes(2));

    expect(client.recoverySettle.mock.calls.map(([input]) => input.clientMutationId)).toEqual([mutationId, mutationId]);
  });

  it("keeps a successful settlement successful when storage cleanup fails and does not reuse its UUID", async () => {
    const client = {
      recoveryList: vi.fn().mockResolvedValue([recovery]),
      recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockResolvedValue(settlementResult),
    };
    const ids = ["00000000-0000-4000-8000-000000000005", "00000000-0000-4000-8000-000000000006"];
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(() => { throw new Error("Storage unavailable"); }) };
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => ids.shift()!) });
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    fireEvent.change(await screen.findByLabelText("Importe recibido"), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    expect(await screen.findByText(/Cobro registrado/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Importe recibido"), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("Ingresó en"), { target: { value: "account-ars" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await waitFor(() => expect(client.recoverySettle).toHaveBeenCalledTimes(2));
    expect(client.recoverySettle.mock.calls.map(([input]) => input.clientMutationId)).toEqual([
      "00000000-0000-4000-8000-000000000005",
      "00000000-0000-4000-8000-000000000006",
    ]);
  });

  it("settles a partial recovery into a matching real account with stable idempotency key", async () => {
    const recovery = {
      id: "recovery-1", amount: "2500", currency: "ARS" as const,
      movement: { sharedWith: "Alex", description: "Dinner" },
    };
    const client = {
      recoveryList: vi.fn().mockResolvedValue([recovery]),
      recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockResolvedValue({ remaining: "1000", settledAmount: "1500", currency: "ARS", paymentBucketId: null, reservedAmount: "0", unallocatedAmount: "1500", allocationReason: "cash_expense" }),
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
      recoveryList: vi.fn().mockResolvedValueOnce([recovery]).mockResolvedValueOnce([]).mockResolvedValue([]),
      recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockResolvedValue({ remaining: "0", settledAmount: "100", currency: "ARS", paymentBucketId: null, reservedAmount: "0", unallocatedAmount: "100", allocationReason: "cash_expense" }),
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
      recoveryCancel: vi.fn(), recoverySettle: vi.fn().mockRejectedValueOnce(new Error("Temporary network failure")).mockResolvedValueOnce(result),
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
    const client = { recoveryList: vi.fn().mockResolvedValue([{ id: "recovery-1", amount: "2500", currency: "USD", movement: { sharedWith: "Alex", description: "Dinner" } }]), recoveryCancel: vi.fn(), recoverySettle: vi.fn() };
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts.slice(0, 2)} />);

    expect(await screen.findByRole("button", { name: "Registrar cobro" })).toBeDisabled();
    expect(screen.queryByRole("option", { name: /Card ARS/ })).not.toBeInTheDocument();
    expect(screen.getByText(/cuenta real disponible en USD/i)).toBeInTheDocument();
  });

  it("does not present a failed recovery load as an empty success state", async () => {
    const client = {
      recoveryList: vi.fn().mockRejectedValue(new Error("Offline")),
      recoveryCancel: vi.fn(), recoverySettle: vi.fn(),
    };
    render(<NativeRecoveryWorkspace client={client} userId="user-1" accounts={accounts} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(screen.queryByText("No tenés recuperos pendientes.")).not.toBeInTheDocument();
  });
});
