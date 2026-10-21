import { describe, expect, it, vi } from "vitest";

import {
  dashboardOverviewQueryEnabled,
  loadDashboardOverviewCache,
} from "@/lib/offline/dashboard-overview-adapter";
import { MemoryOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";

const userId = "nacho";
const cachedOverview = {
  accounts: [], buckets: [], toAssign: [], reconciliation: [], fxRateUsdArs: null,
  netWorth: {
    assetsByCurrency: [], cardDebtByCurrency: [], contactCreditByCurrency: [],
    contactDebtByCurrency: [], legacyRecoveryByCurrency: [], netWorthByCurrency: [],
    netWorthArs: null, netWorthUsd: null,
  },
};

describe("dashboard overview cache bootstrap", () => {
  it("keeps the Android overview query disabled until its cache read settles", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({ userId, version: "dashboard-overview-v2", capturedAt: "2026-09-07T12:00:00.000Z", payload: cachedOverview });

    expect(dashboardOverviewQueryEnabled(true, false)).toBe(false);
    await expect(loadDashboardOverviewCache({ isAndroid: true, userId, repository })).resolves.toEqual({
      data: cachedOverview, source: "snapshot", capturedAt: "2026-09-07T12:00:00.000Z",
    });
    expect(dashboardOverviewQueryEnabled(true, true)).toBe(true);
  });

  it("does not read IndexedDB and keeps the normal query immediate on desktop", async () => {
    const repository = { save: vi.fn(), latest: vi.fn() };

    await expect(loadDashboardOverviewCache({ isAndroid: false, userId, repository })).resolves.toBeUndefined();
    expect(repository.latest).not.toHaveBeenCalled();
    expect(dashboardOverviewQueryEnabled(false, false)).toBe(true);
  });

  it("safely ignores a cached payload with a numeric money field", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({
      userId,
      version: "dashboard-overview-v2",
      capturedAt: "2026-09-07T12:00:00.000Z",
      payload: { ...cachedOverview, accounts: [{ id: "account-1", name: "Cash", type: "cash", currency: "ARS", paymentBucketId: null, balance: 1000 }] },
    });

    await expect(loadDashboardOverviewCache({ isAndroid: true, userId, repository })).resolves.toBeUndefined();
  });

  it("cannot let a late cache result overwrite fresher server data because the query starts only after bootstrap", async () => {
    let finishCacheRead!: () => void;
    const repository = {
      save: vi.fn(),
      latest: vi.fn(() => new Promise<undefined>((resolve) => { finishCacheRead = () => resolve(undefined); })),
    };
    const bootstrap = loadDashboardOverviewCache({ isAndroid: true, userId, repository });

    expect(dashboardOverviewQueryEnabled(true, false)).toBe(false);
    finishCacheRead();
    await bootstrap;
    expect(dashboardOverviewQueryEnabled(true, true)).toBe(true);
  });
});
