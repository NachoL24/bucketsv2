/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NativeAccountCreate, NativeAccountDetail } from "./account-workspace";

const detail = {
  id: "account-1",
  name: "Everyday",
  type: "bank" as const,
  currency: "ARS" as const,
  balance: "1250.50",
  movements: [{
    id: "movement-1",
    type: "income",
    occurredAt: "2026-10-12T12:00:00.000Z",
    description: "Salary",
    amount: "1250.50",
    currency: "ARS" as const,
    counterpartAccountName: null,
    counterpartBucketName: null,
  }],
};

const otherDetail = { ...detail, id: "account-2", name: "Savings" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makeClient() {
  return {
    accountCreate: vi.fn().mockResolvedValue({ id: "account-new" }),
    accountCreateCreditCard: vi.fn().mockResolvedValue({ id: "card-new" }),
    accountDetail: vi.fn().mockResolvedValue(detail),
    accountUpdate: vi.fn().mockResolvedValue({ id: detail.id }),
    accountArchive: vi.fn().mockResolvedValue({ id: detail.id }),
    accountSetBalance: vi.fn().mockResolvedValue({ id: "adjustment-1" }),
    accountGetReconciliation: vi.fn().mockResolvedValue({
      accountId: detail.id,
      currency: "ARS",
      computedBalance: detail.balance,
      lastAdjustment: null,
      latestBankSnapshot: null,
    }),
    accountReconcile: vi.fn().mockResolvedValue({ id: "reconciliation-1" }),
  };
}

function openSecondaryActions() {
  fireEvent.click(screen.getByRole("button", { name: "Más acciones" }));
}

describe("NativeAccountDetail", () => {
  it("loads the real account balance and movement history", async () => {
    const client = makeClient();
    render(<NativeAccountDetail client={client} id={detail.id} />);

    expect(await screen.findByRole("heading", { name: "Everyday" })).toBeInTheDocument();
    expect(screen.getAllByText(/1\.250,50/)).toHaveLength(2);
    expect(screen.getByText("Salary")).toBeInTheDocument();
    expect(client.accountDetail).toHaveBeenCalledWith({ id: detail.id });
  });

  it("keeps the balance and primary actions visible while grouping secondary account actions", async () => {
    const client = makeClient();
    render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    expect(screen.getByRole("button", { name: "Ajustar saldo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconciliar" })).toBeInTheDocument();
    expect(screen.getAllByText(/1\.250,50/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Renombrar" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Más acciones" }));
    expect(screen.getByRole("button", { name: "Más acciones" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Renombrar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archivar" })).toBeInTheDocument();
  });

  it("does not offer balance adjustment or reconciliation for credit cards", async () => {
    const client = makeClient();
    client.accountDetail.mockResolvedValue({ ...detail, type: "credit_card" });
    render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    expect(screen.queryByRole("button", { name: "Ajustar saldo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reconciliar" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Más acciones" }));
    expect(screen.getByRole("button", { name: "Renombrar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archivar" })).toBeInTheDocument();
  });

  it("adjusts a real account by submitting the target balance to the canonical action", async () => {
    const client = makeClient();
    const onRefresh = vi.fn();
    render(<NativeAccountDetail client={client} id={detail.id} onRefresh={onRefresh} />);

    await screen.findByRole("heading", { name: "Everyday" });
    fireEvent.click(screen.getByRole("button", { name: "Ajustar saldo" }));
    fireEvent.change(screen.getByLabelText("Saldo real"), { target: { value: "1500.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar ajuste" }));

    await waitFor(() => {
      expect(client.accountSetBalance).toHaveBeenCalledWith({ id: detail.id, targetBalance: "1500.00" });
    });
    expect(onRefresh).toHaveBeenCalled();
  });

  it("loads reconciliation context before saving the observed balance and notes", async () => {
    const client = makeClient();
    render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    fireEvent.click(screen.getByRole("button", { name: "Reconciliar" }));
    expect(await screen.findByText(/saldo calculado/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Saldo del banco"), { target: { value: "1300" } });
    fireEvent.change(screen.getByLabelText("Notas"), { target: { value: "Cierre de mes" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar conciliación" }));

    await waitFor(() => {
      expect(client.accountReconcile).toHaveBeenCalledWith({
        id: detail.id,
        observedBalance: "1300",
        notes: "Cierre de mes",
      });
    });
  });

  it("previews open and resolved reconciliation outcomes from the computed balance and latest snapshot", async () => {
    const client = makeClient();
    client.accountGetReconciliation.mockResolvedValue({
      accountId: detail.id,
      currency: "ARS",
      computedBalance: "1250.50",
      lastAdjustment: { id: "adjustment-1", occurredAt: "2026-10-01T12:00:00.000Z", description: "Balance correction", delta: "5" },
      latestBankSnapshot: {
        id: "snapshot-1",
        observedBalance: "1200",
        computedBalance: "1240",
        difference: "-40",
        status: "open",
        observedAt: "2026-10-15T12:00:00.000Z",
        notes: "Previous statement",
      },
    });
    render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    fireEvent.click(screen.getByRole("button", { name: "Reconciliar" }));

    expect(await screen.findByText(/Última reconciliación/)).toBeInTheDocument();
    expect(screen.getByText(/Diferencia:.*40,00/)).toBeInTheDocument();
    expect(screen.getByText(/sin modificar los movimientos/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Saldo del banco"), { target: { value: "1300" } });
    expect(screen.getByText(/La diferencia queda registrada como abierta/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Saldo del banco"), { target: { value: "1250.50" } });
    expect(screen.getByText(/se va a marcar como resuelta/i)).toBeInTheDocument();
  });

  it("clears the previous account form while the next account is loading", async () => {
    const client = makeClient();
    const nextDetail = deferred<typeof detail>();
    client.accountDetail.mockResolvedValueOnce(detail).mockReturnValueOnce(nextDetail.promise);
    const view = render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} />);

    expect(screen.getByRole("status")).toHaveTextContent("Cargando cuenta");
    expect(screen.queryByRole("heading", { name: "Everyday" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();

    nextDetail.resolve(otherDetail);
    expect(await screen.findByRole("heading", { name: "Savings" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();
  });

  it.each(["resolve", "reject"] as const)("ignores a stale account detail %s after switching ids", async (outcome) => {
    const client = makeClient();
    const oldRequest = deferred<typeof detail>();
    client.accountDetail.mockReturnValueOnce(oldRequest.promise).mockResolvedValueOnce(otherDetail);
    const view = render(<NativeAccountDetail client={client} id={detail.id} />);
    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} />);

    expect(await screen.findByRole("heading", { name: "Savings" })).toBeInTheDocument();
    if (outcome === "resolve") oldRequest.resolve(detail);
    else oldRequest.reject(new Error("Old account failed"));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Savings" })).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Everyday" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ignores a late reconciliation result from the previously selected account", async () => {
    const client = makeClient();
    const oldReconciliation = deferred<Awaited<ReturnType<typeof client.accountGetReconciliation>>>();
    client.accountDetail.mockResolvedValueOnce(detail).mockResolvedValueOnce(otherDetail);
    client.accountGetReconciliation.mockReturnValueOnce(oldReconciliation.promise).mockResolvedValueOnce({
      accountId: otherDetail.id,
      currency: "ARS",
      computedBalance: "2200",
      lastAdjustment: null,
      latestBankSnapshot: { id: "new-snapshot", observedBalance: "2200", computedBalance: "2200", difference: "0", status: "resolved", observedAt: "2026-10-19T12:00:00.000Z", notes: "Current account" },
    });
    const view = render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    fireEvent.click(screen.getByRole("button", { name: "Reconciliar" }));
    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} />);
    await screen.findByRole("heading", { name: "Savings" });
    fireEvent.click(screen.getByRole("button", { name: "Reconciliar" }));
    expect(await screen.findByText(/Current account/)).toBeInTheDocument();

    oldReconciliation.resolve({
      accountId: detail.id,
      currency: "ARS",
      computedBalance: "1250.50",
      lastAdjustment: null,
      latestBankSnapshot: { id: "old-snapshot", observedBalance: "1200", computedBalance: "1250.50", difference: "50.50", status: "open", observedAt: "2026-10-18T12:00:00.000Z", notes: "Old account" },
    });

    await waitFor(() => expect(screen.getByText(/Current account/)).toBeInTheDocument());
    expect(screen.queryByText(/Old account/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Savings" })).toBeInTheDocument();
  });

  it("does not let a previous account mutation completion refresh or alter the current account", async () => {
    const client = makeClient();
    const update = deferred<unknown>();
    client.accountDetail.mockResolvedValueOnce(detail).mockResolvedValueOnce(otherDetail);
    client.accountUpdate.mockReturnValueOnce(update.promise);
    const onRefresh = vi.fn();
    const view = render(<NativeAccountDetail client={client} id={detail.id} onRefresh={onRefresh} />);

    await screen.findByRole("heading", { name: "Everyday" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Everyday updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar nombre" }));
    await waitFor(() => expect(client.accountUpdate).toHaveBeenCalledWith({ id: detail.id, name: "Everyday updated" }));

    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} onRefresh={onRefresh} />);
    expect(await screen.findByRole("heading", { name: "Savings" })).toBeInTheDocument();
    await waitFor(() => expect(client.accountDetail).toHaveBeenCalledTimes(2));
    await act(async () => {
      update.resolve({ id: detail.id });
      await update.promise;
    });

    expect(onRefresh).not.toHaveBeenCalled();
    expect(client.accountDetail).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows archive rejection in the default view without an action form", async () => {
    const client = makeClient();
    client.accountArchive.mockRejectedValue(new Error("No se pudo archivar la cuenta."));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo archivar la cuenta.");
    expect(view.container.querySelector("form")).toBeNull();
  });

  it("does not run a previous account archive callback after switching accounts", async () => {
    const client = makeClient();
    const archive = deferred<unknown>();
    client.accountArchive.mockReturnValueOnce(archive.promise);
    client.accountDetail.mockResolvedValueOnce(detail).mockResolvedValueOnce(otherDetail);
    const onArchive = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = render(<NativeAccountDetail client={client} id={detail.id} onArchive={onArchive} />);

    await screen.findByRole("heading", { name: "Everyday" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    await waitFor(() => expect(client.accountArchive).toHaveBeenCalledWith({ id: detail.id }));
    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} onArchive={onArchive} />);
    await screen.findByRole("heading", { name: "Savings" });
    archive.resolve({ id: detail.id });

    await waitFor(() => expect(onArchive).not.toHaveBeenCalled());
    expect(screen.getByRole("heading", { name: "Savings" })).toBeInTheDocument();
  });

  it("does not show a previous account mutation failure on the current account", async () => {
    const client = makeClient();
    const update = deferred<unknown>();
    client.accountDetail.mockResolvedValueOnce(detail).mockResolvedValueOnce(otherDetail);
    client.accountUpdate.mockReturnValueOnce(update.promise);
    const view = render(<NativeAccountDetail client={client} id={detail.id} />);

    await screen.findByRole("heading", { name: "Everyday" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Everyday updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar nombre" }));
    await waitFor(() => expect(client.accountUpdate).toHaveBeenCalled());

    view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} />);
    expect(await screen.findByRole("heading", { name: "Savings" })).toBeInTheDocument();
    await act(async () => {
      update.reject(new Error("Old account update failed"));
      await update.promise.catch(() => undefined);
    });

    expect(screen.getByRole("heading", { name: "Savings" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("NativeAccountCreate", () => {
  it("creates a real account with its optional opening balance", async () => {
    const client = {
      accountCreate: vi.fn().mockResolvedValue({ id: "new-account" }),
      accountCreateCreditCard: vi.fn(),
    };
    const onCreated = vi.fn();
    render(<NativeAccountCreate client={client} onCreated={onCreated} />);

    fireEvent.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Cash" } });
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "cash" } });
    fireEvent.change(screen.getByLabelText("Moneda"), { target: { value: "USD" } });
    fireEvent.change(await screen.findByLabelText("Saldo inicial (opcional)"), { target: { value: "120.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));

    await waitFor(() => expect(client.accountCreate).toHaveBeenCalledWith({
      name: "Cash",
      type: "cash",
      currency: "USD",
      initialBalance: "120.50",
    }));
    expect(onCreated).toHaveBeenCalled();
    expect(client.accountCreateCreditCard).not.toHaveBeenCalled();
  });

  it("uses the card workflow instead of real-account creation for credit cards", async () => {
    const client = {
      accountCreate: vi.fn(),
      accountCreateCreditCard: vi.fn().mockResolvedValue({ id: "card-account" }),
    };
    render(<NativeAccountCreate client={client} />);

    fireEvent.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Travel" } });
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "credit_card" } });
    fireEvent.change(await screen.findByLabelText("Bucket de pago (opcional)"), { target: { value: "Travel payment" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));

    await waitFor(() => expect(client.accountCreateCreditCard).toHaveBeenCalledWith({
      name: "Travel",
      currency: "ARS",
      paymentBucketName: "Travel payment",
    }));
    expect(client.accountCreate).not.toHaveBeenCalled();
  });
});

it.each([['rename','Nombre','Everyday'],['adjust','Saldo real','1250.50']] as const)("opens %s from a compact account card with the loaded account values", async (initialAction,label,value) => {
  const client=makeClient();
  render(<NativeAccountDetail client={client} id={detail.id} initialAction={initialAction} />);
  expect(await screen.findByLabelText(label)).toHaveValue(value);
});

it("opens reconciliation selected from the account card through the existing client", async () => {
  const client=makeClient();
  render(<NativeAccountDetail client={client} id={detail.id} initialAction="reconcile" />);
  await screen.findByLabelText("Saldo del banco");
  await waitFor(()=>expect(client.accountGetReconciliation).toHaveBeenCalledWith({id:detail.id}));
});

it("never archives a stale account when the selected card changes before its read completes", async () => {
  const first=deferred<typeof detail>();const second=deferred<typeof detail>();
  const client=makeClient();client.accountDetail.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const confirmation=vi.spyOn(window,"confirm").mockReturnValue(true);
  const view=render(<NativeAccountDetail client={client} id={detail.id} initialAction="archive" />);
  view.rerender(<NativeAccountDetail client={client} id={otherDetail.id} initialAction="archive" />);
  await act(async()=>{first.resolve(detail);await first.promise;});
  expect(client.accountArchive).not.toHaveBeenCalled();
  await act(async()=>{second.resolve(otherDetail);await second.promise;});
  await waitFor(()=>expect(client.accountArchive).toHaveBeenCalledTimes(1));
  expect(client.accountArchive).toHaveBeenCalledWith({id:otherDetail.id});
  confirmation.mockRestore();
});
