import { describe, expect, it, vi } from "vitest";

import {
  MemoryOutboxRepository,
  STALE_SYNCING_LEASE_MS,
  type OfflineMovementCommand,
} from "@/lib/offline/outbox";
import { syncOutbox } from "@/lib/offline/sync";

const command: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000011",
  payload: { type: "income", amountTo: "1000" },
  createdAt: "2026-09-02T00:00:00.000Z",
};

describe("offline sync", () => {
  it("sends pending commands in FIFO order and marks them synced", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);
    const sent: string[] = [];

    const result = await syncOutbox(outbox, async (entry) => {
      sent.push(entry.clientMutationId);
    });

    expect(sent).toEqual([command.clientMutationId]);
    expect(result).toEqual({ synced: 1, failed: 0 });
    await expect(outbox.pending()).resolves.toHaveLength(0);
  });

  it("keeps failed commands retryable and reports the failure", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);

    const result = await syncOutbox(outbox, async () => {
      throw new Error("Network unavailable");
    });

    expect(result).toEqual({ synced: 0, failed: 1 });
    await expect(outbox.pending()).resolves.toEqual([
      expect.objectContaining({ status: "failed", attempts: 1 }),
    ]);
  });

  it("retries a command left syncing after its lease expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T00:00:00.000Z"));
    try {
      const outbox = new MemoryOutboxRepository();
      await outbox.enqueue(command);
      await outbox.markSyncing(command.clientMutationId);
      vi.advanceTimersByTime(STALE_SYNCING_LEASE_MS);
      const sent: string[] = [];

      const result = await syncOutbox(outbox, async (entry) => {
        sent.push(entry.clientMutationId);
      });

      expect(sent).toEqual([command.clientMutationId]);
      expect(result).toEqual({ synced: 1, failed: 0 });
      await expect(outbox.pending()).resolves.toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers a syncing command with a malformed lease timestamp", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);
    await outbox.markSyncing(command.clientMutationId);
    const entries = (outbox as unknown as { entries: Map<string, { updatedAt: string }> }).entries;
    entries.get(command.clientMutationId)!.updatedAt = "not-a-timestamp";

    const result = await syncOutbox(outbox, async () => undefined);

    expect(result).toEqual({ synced: 1, failed: 0 });
  });

  it("allows only one concurrent sync to claim an expired lease", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T00:00:00.000Z"));
    try {
      const outbox = new MemoryOutboxRepository();
      await outbox.enqueue(command);
      await outbox.markSyncing(command.clientMutationId);
      vi.advanceTimersByTime(STALE_SYNCING_LEASE_MS);
      const sent: string[] = [];
      let releaseSend: () => void = () => undefined;
      const sendStarted = new Promise<void>((resolve) => {
        releaseSend = resolve;
      });
      const send = async (entry: { clientMutationId: string }) => {
        sent.push(entry.clientMutationId);
        await sendStarted;
      };

      const first = syncOutbox(outbox, send);
      const second = syncOutbox(outbox, send);
      await Promise.resolve();
      await Promise.resolve();
      expect(sent).toEqual([command.clientMutationId]);
      expect(await second).toEqual({ synced: 0, failed: 0 });
      releaseSend();
      expect(await first).toEqual({ synced: 1, failed: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry a command with a current syncing lease", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);
    await outbox.markSyncing(command.clientMutationId);

    const result = await syncOutbox(outbox, async () => {
      throw new Error("a current lease must not be sent twice");
    });

    expect(result).toEqual({ synced: 0, failed: 0 });
  });
});
