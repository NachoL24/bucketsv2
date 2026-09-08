import { describe, expect, it, vi } from "vitest";

import {
  DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
  loadDashboardOverview,
} from "@/lib/offline/dashboard-overview-adapter";
import { MemoryOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";

type Overview = {
  accounts: Array<{ id: string; balance: string }>;
};

const capturedAt = "2026-09-07T12:00:00.000Z";
const overview: Overview = {
  accounts: [{ id: "account-1", balance: "1000" }],
};

describe("dashboard overview adapter", () => {
  it("uses a valid stored Android snapshot and labels it snapshot when the server fetch fails", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt,
      payload: overview,
    });
    const fetchOverview = vi.fn(async (): Promise<Overview> => {
      throw new Error("Network unavailable");
    });

    await expect(
      loadDashboardOverview({
        isAndroid: true,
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
        fetchOverview: async () => overview,
        repository,
        now: () => now,
      }),
    ).resolves.toEqual({ data: overview, source: "server", capturedAt: now });

    await expect(repository.latest(DASHBOARD_OVERVIEW_SNAPSHOT_VERSION)).resolves.toEqual({
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt: now,
      payload: overview,
    });
  });

  it("does not use a stored snapshot outside Android", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({
      version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
      capturedAt,
      payload: overview,
    });
    const failure = new Error("Network unavailable");

    await expect(
      loadDashboardOverview({
        isAndroid: false,
        fetchOverview: async (): Promise<Overview> => {
          throw failure;
        },
        repository,
      }),
    ).rejects.toBe(failure);
  });
});
