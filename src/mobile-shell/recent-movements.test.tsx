/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("NativeRecentMovements", () => {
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
});
