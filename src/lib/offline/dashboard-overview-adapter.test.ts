import { describe, expect, it, vi } from "vitest";

import {
  DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
  isDashboardOverview,
  loadDashboardOverview,
} from "@/lib/offline/dashboard-overview-adapter";
import { MemoryOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";

const dashboardPayload = {
  accounts: [{ id: "account-1", name: "Cash", type: "cash", currency: "ARS", paymentBucketId: null, balance: "1000" }],
  buckets: [{ id: "bucket-1", name: "Food", currency: "ARS", monthlyTarget: null, goalTarget: null, available: "50", isPaymentBucket: false }],
  toAssign: [{ currency: "ARS", amount: "950" }],
  reconciliation: [{ currency: "ARS", realBalance: "1000", allocations: "50", toAssign: "950", unexplainedDifference: "0", isReconciled: true }],
  fxRateUsdArs: null,
  netWorth: {
    assetsByCurrency: [{ currency: "ARS", amount: "1000" }],
    cardDebtByCurrency: [{ currency: "ARS", amount: "0" }],
    contactCreditByCurrency: [{ currency: "ARS", amount: "0" }, { currency: "USD", amount: "0" }],
    contactDebtByCurrency: [{ currency: "ARS", amount: "0" }, { currency: "USD", amount: "0" }],
    legacyRecoveryByCurrency: [{ currency: "ARS", amount: "0" }, { currency: "USD", amount: "0" }],
    netWorthByCurrency: [{ currency: "ARS", amount: "1000" }],
    netWorthArs: null,
    netWorthUsd: null,
  },
};

const capturedAt = "2026-09-07T12:00:00.000Z";
const userId = "nacho";
const overview = dashboardPayload;

describe("dashboard overview adapter", () => {
  it.each([
    ["account balance", { ...dashboardPayload, accounts: [{ ...dashboardPayload.accounts[0], balance: 1000 }] }],
    ["bucket availability", { ...dashboardPayload, buckets: [{ ...dashboardPayload.buckets[0], available: 50 }] }],
    ["to-assign amount", { ...dashboardPayload, toAssign: [{ currency: "ARS", amount: 950 }] }],
    ["nullable FX rate", { ...dashboardPayload, fxRateUsdArs: 1000 }],
    ["net-worth money row", { ...dashboardPayload, netWorth: { ...dashboardPayload.netWorth, assetsByCurrency: [{ currency: "ARS", amount: 1000 }] } }],
  ])("rejects malformed %s in a cached dashboard payload", (_field, payload) => {
    expect(isDashboardOverview(payload)).toBe(false);
  });

  it("requires all nested dashboard fields consumed by the component", () => {
    expect(isDashboardOverview(dashboardPayload)).toBe(true);
    expect(isDashboardOverview({ ...dashboardPayload, netWorth: {
      assetsByCurrency: dashboardPayload.netWorth.assetsByCurrency,
      cardDebtByCurrency: dashboardPayload.netWorth.cardDebtByCurrency,
      netWorthByCurrency: dashboardPayload.netWorth.netWorthByCurrency,
      netWorthArs: dashboardPayload.netWorth.netWorthArs,
      netWorthUsd: dashboardPayload.netWorth.netWorthUsd,
    } })).toBe(false);
    expect(isDashboardOverview({ ...dashboardPayload, reconciliation: [{ ...dashboardPayload.reconciliation[0], isReconciled: "true" }] })).toBe(false);
    expect(isDashboardOverview({ ...dashboardPayload, netWorth: { ...dashboardPayload.netWorth, cardDebtByCurrency: null } })).toBe(false);
  });

  it("allows old snapshots without assignment but rejects incomplete new estimates", () => {
    expect(isDashboardOverview(dashboardPayload)).toBe(true);
    expect(isDashboardOverview({ ...dashboardPayload, assignment: { status: "missing_reference", closeMonth: "2026-11" } })).toBe(true);
    expect(isDashboardOverview({ ...dashboardPayload, assignment: { status: "estimated", closeMonth: "2026-11", toAssignArs: "0" } })).toBe(false);
  });

  it("does not fall back to a v1 account-only snapshot for inclusive wealth", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({ userId, version: "dashboard-overview-v1", capturedAt, payload: dashboardPayload });
    expect(DASHBOARD_OVERVIEW_SNAPSHOT_VERSION).toBe("dashboard-overview-v2");
    await expect(loadDashboardOverview({
      isAndroid: true,
      userId,
      fetchOverview: async () => { throw new Error("Network unavailable"); },
      repository,
      now: () => capturedAt,
    })).rejects.toThrow("Network unavailable");
  });
  it("uses a valid stored Android snapshot and labels it snapshot when the server fetch fails", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({
      userId,
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt,
      payload: overview,
    });
    const fetchOverview = vi.fn(async (): Promise<typeof overview> => {
      throw new Error("Network unavailable");
    });

    await expect(
      loadDashboardOverview({
        isAndroid: true,
        userId,
        fetchOverview,
        repository,
      }),
    ).resolves.toEqual({ data: overview, source: "snapshot", capturedAt });

    expect(fetchOverview).toHaveBeenCalledOnce();
  });

  it("stores a fresh Android server response with the stable version and current ISO timestamp", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    const now = "2026-09-07T12:05:00.000Z";

    await expect(
      loadDashboardOverview({
        isAndroid: true,
        userId,
        fetchOverview: async () => overview,
        repository,
        now: () => now,
      }),
    ).resolves.toEqual({ data: overview, source: "server", capturedAt: now });

    await expect(repository.latest(DASHBOARD_OVERVIEW_SNAPSHOT_VERSION, userId)).resolves.toEqual({
      userId,
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt: now,
      payload: overview,
    });
  });

  it("does not use a stored snapshot outside Android", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({
      userId,
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt,
      payload: overview,
    });
    const failure = new Error("Network unavailable");

    await expect(
      loadDashboardOverview({
        isAndroid: false,
        userId,
        fetchOverview: async (): Promise<typeof overview> => {
          throw failure;
        },
        repository,
      }),
    ).rejects.toBe(failure);
  });
});

describe("dashboard summary snapshot validation", () => {
  const summary = { totals: [], recoveryTotals: [], reconciliationIssues: [], overspentBucketIds: [], recentMovements: [] };
  it("accepts legacy scoped snapshots and the new bounded summary", () => {
    expect(isDashboardOverview(dashboardPayload)).toBe(true);
    expect(isDashboardOverview({ ...dashboardPayload, summary })).toBe(true);
  });
  it.each([
    { ...summary, recoveryTotals: [{ currency: "ARS", total: 100, count: 1 }] },
    { ...summary, overspentBucketIds: [123] },
    { ...summary, totals: [{ currency: "ARS", real: {}, debt: "0", toAssign: "0" }] },
    { ...summary, recentMovements: [{ id: "x", type: "expense", occurredAt: "today", amountFrom: 10 }] },
  ])("rejects malformed persisted summary fields", (invalid) => {
    expect(isDashboardOverview({ ...dashboardPayload, summary: invalid })).toBe(false);
  });
});
