import { describe, expect, expectTypeOf, it } from "vitest";

import {
  MemoryOverviewSnapshotRepository,
  type IndexedDbOverviewSnapshotRepository,
  type OfflineOverviewSnapshot,
  type OverviewSnapshotRepository,
} from "@/lib/offline/overview-snapshot-repository";

const snapshot = (version = "overview-v1"): OfflineOverviewSnapshot => ({
  version,
  capturedAt: "2026-09-07T12:00:00.000Z",
  payload: {
    accounts: [{ id: "account-1", balance: "1000" }],
    totals: { available: "1000" },
  },
});

describe("offline overview snapshot repository", () => {
  it("stores and returns the latest canonical overview snapshot", async () => {
    const repository: OverviewSnapshotRepository = new MemoryOverviewSnapshotRepository();
    const first = snapshot();
    const latest = {
      ...snapshot(),
      capturedAt: "2026-09-07T12:05:00.000Z",
      payload: { accounts: [], totals: { available: "0" } },
    };

    await repository.save(first);
    await repository.save(latest);

    await expect(repository.latest("overview-v1")).resolves.toEqual(latest);
  });

  it("returns no snapshot when the required version differs", async () => {
    const repository = new MemoryOverviewSnapshotRepository();
    await repository.save(snapshot("overview-v1"));

    await expect(repository.latest("overview-v2")).resolves.toBeUndefined();
  });

  it("requires the IndexedDB repository to share the snapshot contract", () => {
    expectTypeOf<IndexedDbOverviewSnapshotRepository>().toMatchTypeOf<OverviewSnapshotRepository>();
  });
});
