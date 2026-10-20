/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("NativeAccountDetail", () => {
  it("loads the real account balance and movement history", async () => {
    const client = makeClient();
    render(<NativeAccountDetail client={client} id={detail.id} />);

    expect(await screen.findByRole("heading", { name: "Everyday" })).toBeInTheDocument();
    expect(screen.getAllByText(/1\.250,50/)).toHaveLength(2);
    expect(screen.getByText("Salary")).toBeInTheDocument();
    expect(client.accountDetail).toHaveBeenCalledWith({ id: detail.id });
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
