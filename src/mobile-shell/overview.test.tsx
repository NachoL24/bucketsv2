import type { FeatureClient } from "@/features/shared/client";
import { preset } from "@/features/dashboard/preferences";
/** @vitest-environment jsdom */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MobileOverview } from "./overview";
const mocks = vi.hoisted(() => ({ latest: vi.fn(), save: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/offline/overview-snapshot-repository", () => ({
  IndexedDbOverviewSnapshotRepository: class { latest = mocks.latest; save = mocks.save; },
}));
vi.mock("./session-lifecycle", () => ({ refreshSession: mocks.refresh }));
const client = {
  recurrentRuleListReminders: vi.fn().mockResolvedValue([]),
  dashboardGet: vi.fn().mockResolvedValue(preset("budget")),
  userSetFxRate: vi.fn().mockResolvedValue({ ok: true }),
} as unknown as FeatureClient;
const data = {
  accounts: [{ id: "a", name: "Synthetic cash", type: "cash", currency: "ARS", paymentBucketId: null, balance: "123" }],
  buckets: [{ id: "b-1", name: "Travel", currency: "USD", available: "54", monthlyTarget: null, goalTarget: null, isPaymentBucket: false }], toAssign: [{ currency: "ARS", amount: "123" }], reconciliation: [], fxRateUsdArs: null,
  netWorth: {
    assetsByCurrency: [], cardDebtByCurrency: [], contactCreditByCurrency: [],
    contactDebtByCurrency: [], legacyRecoveryByCurrency: [], netWorthByCurrency: [],
    netWorthArs: null, netWorthUsd: null,
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.recurrentRuleListReminders).mockResolvedValue([]);
  vi.mocked(client.dashboardGet).mockResolvedValue(preset("budget"));
  vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://api.test");
  mocks.latest.mockResolvedValue({ userId: "user-a", version: "dashboard-overview-v2", capturedAt: "2026-01-01T00:00:00Z", payload: data });
  mocks.save.mockResolvedValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe("local overview", () => {
  it("opens the selected real account or bucket detail from its summary row", async () => {
    mocks.refresh.mockImplementation(() => new Promise(() => {}));
    const onSelectAccount = vi.fn();
    const onSelectBucket = vi.fn();
    const view = render(<MobileOverview client={client} userId="user-a" route="accounts" onSelectAccount={onSelectAccount} onSelectBucket={onSelectBucket} />);

    fireEvent.click(await screen.findByRole("button", { name: "Abrir cuenta Synthetic cash" }));
    expect(onSelectAccount).toHaveBeenCalledWith("a");
    view.rerender(<MobileOverview client={client} userId="user-a" route="buckets" onSelectAccount={onSelectAccount} onSelectBucket={onSelectBucket} />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir bucket Travel" }));
    expect(onSelectBucket).toHaveBeenCalledWith("b-1");
  });

  it("publishes the current authenticated overview so detail workflows can use matching account choices", async () => {
    mocks.refresh.mockImplementation(() => new Promise(() => {}));
    const onOverview = vi.fn();
    render(<MobileOverview client={client} userId="user-a" route="buckets" onOverview={onOverview} />);

    await screen.findByRole("button", { name: "Abrir bucket Travel" });
    expect(onOverview).toHaveBeenCalledWith(expect.objectContaining({ accounts: data.accounts, buckets: data.buckets }));
  });

  it("renders the scoped snapshot before refresh or network completes and keeps it on local navigation", async () => {
    mocks.refresh.mockImplementation(() => new Promise(() => {}));
    const fetch = vi.spyOn(globalThis, "fetch");
    const view = render(<MobileOverview client={client} userId="user-a" route="summary" />);
    await screen.findByText(/Synthetic cash/);
    expect(screen.getByText(/Último resumen guardado/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    view.rerender(<MobileOverview client={client} userId="user-a" route="accounts" />);
    expect(screen.getByText(/Synthetic cash/)).toBeInTheDocument();
    expect(mocks.latest).toHaveBeenCalledWith("dashboard-overview-v2", "user-a");
  });
  it("retains the snapshot when the request fails", async () => {
    mocks.refresh.mockResolvedValue({ user: { id: "user-a" }, accessToken: "synthetic" });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    render(<MobileOverview client={client} userId="user-a" route="summary" />);
    await screen.findByText(/Synthetic cash/);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("hides an old user's snapshot immediately on user change", async () => {
    mocks.refresh.mockImplementation(() => new Promise(() => {}));
    const view = render(<MobileOverview client={client} userId="user-a" route="summary" />);
    await screen.findByText(/Synthetic cash/);
    mocks.latest.mockImplementation(() => new Promise(() => {}));
    view.rerender(<MobileOverview client={client} userId="user-b" route="summary" />);
    expect(screen.queryByText(/Synthetic cash/)).not.toBeInTheDocument();
  });
  it("updates from the server using bearer auth after reading cache", async () => {
    mocks.refresh.mockResolvedValue({ user: { id: "user-a" }, accessToken: "synthetic" });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ...data, accounts: [{ ...data.accounts[0], name: "Updated cash" }] })));
    render(<MobileOverview client={client} userId="user-a" route="accounts" />);
    await screen.findByText(/Updated cash/);
    expect(fetch).toHaveBeenCalledWith("https://api.test/api/mobile/overview", expect.objectContaining({ headers: { Authorization: "Bearer synthetic" } }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  });

  it("saves an FX reference rate through the authenticated feature client and refreshes overview", async () => {
    mocks.refresh.mockResolvedValue({ user: { id: "user-a" }, accessToken: "synthetic" });
    const updated = { ...data, fxRateUsdArs: "1500", netWorth: { ...data.netWorth, netWorthArs: "123" } };
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(data)))
      .mockResolvedValueOnce(new Response(JSON.stringify(updated)));
    const mutation = vi.mocked(client.userSetFxRate).mockResolvedValue({ ok: true });
    render(<MobileOverview client={client} userId="user-a" route="summary" />);

    fireEvent.click(await screen.findByRole("button", { name: "Editar cotización" }));
    fireEvent.change(screen.getByLabelText("Dólar de referencia"), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cotización" }));

    await waitFor(() => expect(mutation).toHaveBeenCalledWith({ rate: "1500" }));
    await screen.findByText(/Cotización de referencia:.*1\.500/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the FX editor open and skips overview refresh when the server rejects the rate", async () => {
    mocks.refresh.mockResolvedValue({ user: { id: "user-a" }, accessToken: "synthetic" });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(data)));
    const mutation = vi.mocked(client.userSetFxRate).mockRejectedValueOnce(new Error("Invalid reference rate"));
    render(<MobileOverview client={client} userId="user-a" route="summary" />);

    fireEvent.click(await screen.findByRole("button", { name: "Editar cotización" }));
    fireEvent.change(screen.getByLabelText("Dólar de referencia"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cotización" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid reference rate");
    expect(mutation).toHaveBeenCalledWith({ rate: "0" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("does not refresh the newly selected user's overview when a previous user's FX write finishes", async () => {
    mocks.refresh
      .mockResolvedValueOnce({ user: { id: "user-a" }, accessToken: "synthetic-a" })
      .mockResolvedValueOnce({ user: { id: "user-b" }, accessToken: "synthetic-b" });
    let resolveMutation!: (value: { ok: true }) => void;
    const pendingMutation = new Promise<{ ok: true }>((resolve) => { resolveMutation = resolve; });
    const mutation = vi.mocked(client.userSetFxRate).mockReturnValueOnce(pendingMutation);
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(data)));
    const view = render(<MobileOverview client={client} userId="user-a" route="summary" />);

    fireEvent.click(await screen.findByRole("button", { name: "Editar cotización" }));
    fireEvent.change(screen.getByLabelText("Dólar de referencia"), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cotización" }));
    await waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
    view.rerender(<MobileOverview client={client} userId="user-b" route="summary" />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await act(async () => { resolveMutation({ ok: true }); await pendingMutation; });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it("revalidates the scoped snapshot when connectivity returns", async () => {
  mocks.refresh.mockResolvedValue({ user: { id: "user-a" }, accessToken: "synthetic" });
  const request = vi.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ...data, accounts: [{ ...data.accounts[0], name: "Reconnected cash" }] })));
  render(<MobileOverview client={client} userId="user-a" route="accounts" />);
  await screen.findByText(/Synthetic cash/);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  fireEvent(window, new Event("online"));
  await screen.findByText(/Reconnected cash/);
  expect(request).toHaveBeenCalledTimes(2);
});
