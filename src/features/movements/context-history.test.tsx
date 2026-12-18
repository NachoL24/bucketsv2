/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { webFeatures } from "@/features/shared/client";
import { ContextHistoryLink } from "./context-history-link";
import { contextualHistoryHref, historyOriginFromUrl } from "./filters";
import { MovementHistory } from "./history";

const card = "00000000-0000-4000-8000-000000000001";
const envelope = "00000000-0000-4000-8000-000000000002";
const search = (kind: "account" | "bucket", id: string) =>
  new URL(contextualHistoryHref(kind, id), "https://example.test").search;

describe("contextual history", () => {
  it("starts with an account filter only, and preserves the return destination after clearing it", async () => {
    const history = vi.fn().mockResolvedValue({
      rows: [], count: 0, page: 0, accounts: [{ id: card, name: "Visa" }], buckets: [], totals: [],
    });
    const client = { ...webFeatures, history };
    render(<><ContextHistoryLink kind="account" id={card} /><MovementHistory client={client} initialSearch={search("account", card)} /></>);
    expect(screen.getByRole("link", { name: "Buscar y exportar movimientos" })).toHaveAttribute("href", contextualHistoryHref("account", card));
    expect(screen.getByRole("link", { name: "Volver a la cuenta" })).toHaveAttribute("href", `/accounts/${card}`);
    await waitFor(() => expect(history).toHaveBeenCalledWith({ accountId: card, page: 0 }));
    await screen.findByRole("option", { name: "Visa" });
    fireEvent.change(screen.getByLabelText("Cuenta o tarjeta"), { target: { value: "" } });
    await waitFor(() => expect(history).toHaveBeenLastCalledWith({ accountId: undefined, page: 0 }));
    expect(historyOriginFromUrl(window.location.search)).toEqual({ kind: "account", id: card });
  });

  it("opens a different envelope independently, and a general launch has no origin or scope", async () => {
    const history = vi.fn().mockResolvedValue({ rows: [], count: 0, page: 0, accounts: [], buckets: [], totals: [] });
    const client = { ...webFeatures, history };
    const { rerender } = render(<MovementHistory key="card" client={client} initialSearch={search("account", card)} />);
    expect(screen.getByRole("link", { name: "Volver a la cuenta" })).toBeInTheDocument();
    rerender(<MovementHistory key="bucket" client={client} initialSearch={search("bucket", envelope)} />);
    expect(screen.getByRole("link", { name: "Volver al sobre" })).toHaveAttribute("href", `/buckets/${envelope}`);
    await waitFor(() => expect(history).toHaveBeenLastCalledWith({ bucketId: envelope, page: 0 }));
    rerender(<MovementHistory key="general" client={client} />);
    await waitFor(() => expect(history).toHaveBeenLastCalledWith({ page: 0 }));
    expect(screen.queryByRole("link", { name: /Volver a/ })).not.toBeInTheDocument();
  });

  it("does not turn arbitrary origin text into a back link", () => {
    expect(historyOriginFromUrl("?origin=https%3A%2F%2Fexample.test")).toBeNull();
    expect(historyOriginFromUrl(`?origin=account:${card}&origin=bucket:${envelope}`)).toBeNull();
  });
});
