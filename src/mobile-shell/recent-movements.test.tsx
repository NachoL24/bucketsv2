/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FeatureClient } from "@/features/shared/client";
import { NativeRecentMovements } from "./recent-movements";

const row = {
  id: "movement-1",
  occurredAt: "2026-10-19T12:00:00.000Z",
  type: "expense",
  ownAmount: "18.25",
  ownCurrency: "ARS",
  description: "Lunch",
  accountFromId: "account-1",
  accountToId: null,
  bucketId: null,
  accountFrom: "Wallet",
  accountTo: null,
  bucket: null,
  amountFrom: "18.25",
  currencyFrom: "ARS",
  amountTo: null,
  currencyTo: null,
  sharedWith: null,
  aRecuperar: null,
  source: "web",
  ruleInfo: null,
};
const page = (rows: typeof row[]) => ({ rows, count: rows.length, page: 0, accounts: [], buckets: [], totals: [] });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("NativeRecentMovements", () => {
  it.each([["recovery_cancellation", "Cancelación auditada · sin deshacer"], ["payment_reserve_release", "Ajuste de reserva auditado · sin deshacer"]])("keeps audited %s visible without offering destructive deletion", async (source, label) => {
    const history = vi.fn().mockResolvedValue(page([{ ...row, type: "adjustment", source }]));
    const movementDelete = vi.fn();
    const client = { history, movementDelete } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    render(<NativeRecentMovements client={client} />);
    expect(await screen.findByText(label)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Borrar Lunch" })).not.toBeInTheDocument();
    expect(movementDelete).not.toHaveBeenCalled();
  });
  it("deletes a recent movement then refreshes only the first 50-row page", async () => {
    const history = vi.fn().mockResolvedValueOnce(page([row])).mockResolvedValue(page([]));
    const movementDelete = vi.fn().mockResolvedValue({ id: row.id });
    const client = { history, movementDelete } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    render(<NativeRecentMovements client={client} />);

    expect(await screen.findByText("Lunch")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Borrar Lunch" }));

    await waitFor(() => expect(movementDelete).toHaveBeenCalledWith({ id: row.id }));
    await waitFor(() => expect(screen.getByText("Todavía no hay movimientos recientes.")).toBeInTheDocument());
    expect(history).toHaveBeenCalledTimes(2);
    expect(history).toHaveBeenNthCalledWith(1, { page: 0 });
    expect(history).toHaveBeenNthCalledWith(2, { page: 0 });
  });

  it("keeps the movement visible and reports canonical delete errors", async () => {
    const history = vi.fn().mockResolvedValue(page([row]));
    const movementDelete = vi.fn().mockRejectedValue(new Error("Este movimiento está protegido."));
    const client = { history, movementDelete } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    render(<NativeRecentMovements client={client} />);

    expect(await screen.findByText("Lunch")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Borrar Lunch" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Este movimiento está protegido.");
    expect(screen.getByText("Lunch")).toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(1);
  });

  it("keeps the new client's rows when a previous client's history resolves late", async () => {
    const oldRequest = deferred<ReturnType<typeof page>>();
    const newRow = { ...row, id: "movement-2", description: "Current client row" };
    const newRequest = deferred<ReturnType<typeof page>>();
    const oldClient = { history: vi.fn().mockReturnValue(oldRequest.promise), movementDelete: vi.fn() } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const newClient = { history: vi.fn().mockReturnValue(newRequest.promise), movementDelete: vi.fn() } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const view = render(<NativeRecentMovements client={oldClient} />);
    view.rerender(<NativeRecentMovements client={newClient} />);

    newRequest.resolve(page([newRow]));
    expect(await screen.findByText("Current client row")).toBeInTheDocument();
    oldRequest.resolve(page([row]));

    await waitFor(() => expect(screen.getByText("Current client row")).toBeInTheDocument());
    expect(screen.queryByText("Lunch")).not.toBeInTheDocument();
  });

  it("does not let a previous client's rejected history hide the current request", async () => {
    const oldRequest = deferred<ReturnType<typeof page>>();
    const newRequest = deferred<ReturnType<typeof page>>();
    const oldClient = { history: vi.fn().mockReturnValue(oldRequest.promise), movementDelete: vi.fn() } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const newClient = { history: vi.fn().mockReturnValue(newRequest.promise), movementDelete: vi.fn() } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const view = render(<NativeRecentMovements client={oldClient} />);
    view.rerender(<NativeRecentMovements client={newClient} />);

    oldRequest.reject(new Error("Old client failed"));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Cargando movimientos recientes");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    newRequest.resolve(page([]));
    await waitFor(() => expect(screen.getByText("Todavía no hay movimientos recientes.")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not refresh the new client when a previous client's delete completes late", async () => {
    const deletion = deferred<{ id: string }>();
    const newRow = { ...row, id: "movement-2", description: "Current client row" };
    const oldClient = {
      history: vi.fn().mockResolvedValue(page([row])),
      movementDelete: vi.fn().mockReturnValue(deletion.promise),
    } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const newClient = {
      history: vi.fn().mockResolvedValue(page([newRow])),
      movementDelete: vi.fn(),
    } as unknown as Pick<FeatureClient, "history" | "movementDelete">;
    const view = render(<NativeRecentMovements client={oldClient} />);

    expect(await screen.findByText("Lunch")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Borrar Lunch" }));
    await waitFor(() => expect(oldClient.movementDelete).toHaveBeenCalledWith({ id: row.id }));
    view.rerender(<NativeRecentMovements client={newClient} />);
    expect(await screen.findByText("Current client row")).toBeInTheDocument();

    await act(async () => {
      deletion.resolve({ id: row.id });
      await deletion.promise;
    });

    expect(oldClient.history).toHaveBeenCalledTimes(1);
    expect(newClient.history).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Current client row")).toBeInTheDocument();
    expect(screen.queryByText("Lunch")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
