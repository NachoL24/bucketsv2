import { describe, expect, it } from "vitest";

import { loadOverviewSnapshot } from "@/lib/offline/overview-snapshot-loader";
import { MemoryOverviewSnapshotRepository, type OverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";

type Overview = { accounts: Array<{ id: string; balance: string }> };
const version = "overview-v1";
const userId = "nacho";
const capturedAt = "2026-09-07T12:00:00.000Z";
const overview: Overview = { accounts: [{ id: "account-1", balance: "1000" }] };
const isOverview = (payload: unknown): payload is Overview => typeof payload === "object" && payload !== null && Array.isArray((payload as { accounts?: unknown }).accounts);

describe("overview snapshot loader", () => {
  it("returns and stores a versioned server snapshot", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await expect(loadOverviewSnapshot({ fetchOverview: async () => overview, repository, version, userId, isPayload: isOverview, now: () => capturedAt })).resolves.toEqual({ data: overview, source: "server", capturedAt });
    await expect(repository.latest(version, userId)).resolves.toEqual({ userId, version, capturedAt, payload: overview });
  });
  it("returns a matching stored snapshot when fetching fails", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({ userId, version, capturedAt, payload: overview });
    await expect(loadOverviewSnapshot({ fetchOverview: async (): Promise<Overview> => { throw new Error("Network unavailable"); }, repository, version, userId, isPayload: isOverview, now: () => capturedAt })).resolves.toEqual({ data: overview, source: "snapshot", capturedAt });
  });
  it("keeps live server data when saving its snapshot fails", async () => {
    const repository: OverviewSnapshotRepository = { save: async () => { throw new Error("Quota exceeded"); }, latest: async () => undefined };
    await expect(loadOverviewSnapshot({ fetchOverview: async () => overview, repository, version, userId, isPayload: isOverview, now: () => capturedAt })).resolves.toEqual({ data: overview, source: "server", capturedAt });
  });
  it("rejects a corrupt snapshot when fetching fails", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({ userId, version, capturedAt, payload: { unexpected: true } });
    const failure = new Error("Network unavailable");
    await expect(loadOverviewSnapshot({ fetchOverview: async (): Promise<Overview> => { throw failure; }, repository, version, userId, isPayload: isOverview, now: () => capturedAt })).rejects.toBe(failure);
  });

  it("never falls back to another authenticated user's snapshot", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save({ userId: "another-user", version, capturedAt, payload: overview });
    const failure = new Error("Network unavailable");

    await expect(loadOverviewSnapshot({ fetchOverview: async (): Promise<Overview> => { throw failure; }, repository, version, userId, isPayload: isOverview, now: () => capturedAt })).rejects.toBe(failure);
  });
});
