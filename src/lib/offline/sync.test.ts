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
const ownerUserId = "sync-user";

describe("offline sync", () => {
  it("sends pending commands in FIFO order and marks them synced", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);
    const sent: string[] = [];

    const result = await syncOutbox(outbox, async (entry) => {
      sent.push(entry.clientMutationId);
    }, ownerUserId);

    expect(sent).toEqual([command.clientMutationId]);
    expect(result).toEqual({ synced: 1, failed: 0 });
    await expect(outbox.pending(ownerUserId)).resolves.toHaveLength(0);
  });

  it("keeps failed commands retryable and reports the failure", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);

    const result = await syncOutbox(outbox, async () => {
      throw new Error("Network unavailable");
    }, ownerUserId);

    expect(result).toEqual({ synced: 0, failed: 1 });
    await expect(outbox.pending(ownerUserId)).resolves.toEqual([
      expect.objectContaining({ status: "failed", attempts: 1 }),
    ]);
  });

  it("retries a command left syncing after its lease expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T00:00:00.000Z"));
    try {
      const outbox = new MemoryOutboxRepository();
      await outbox.enqueue(command, ownerUserId);
      await outbox.markSyncing(command.clientMutationId, ownerUserId);
      vi.advanceTimersByTime(STALE_SYNCING_LEASE_MS);
      const sent: string[] = [];

      const result = await syncOutbox(outbox, async (entry) => {
        sent.push(entry.clientMutationId);
      }, ownerUserId);

      expect(sent).toEqual([command.clientMutationId]);
      expect(result).toEqual({ synced: 1, failed: 0 });
      await expect(outbox.pending(ownerUserId)).resolves.toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers a syncing command with a malformed lease timestamp", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);
    await outbox.markSyncing(command.clientMutationId, ownerUserId);
    const entries = (outbox as unknown as { entries: Map<string, { clientMutationId: string; updatedAt: string }> }).entries;
    [...entries.values()].find((entry) => entry.clientMutationId === command.clientMutationId)!.updatedAt = "not-a-timestamp";

    const result = await syncOutbox(outbox, async () => undefined, ownerUserId);

    expect(result).toEqual({ synced: 1, failed: 0 });
  });

  it("allows only one concurrent sync to claim an expired lease", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T00:00:00.000Z"));
    try {
      const outbox = new MemoryOutboxRepository();
      await outbox.enqueue(command, ownerUserId);
      await outbox.markSyncing(command.clientMutationId, ownerUserId);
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

      const first = syncOutbox(outbox, send, ownerUserId);
      const second = syncOutbox(outbox, send, ownerUserId);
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
    await outbox.enqueue(command, ownerUserId);
    await outbox.markSyncing(command.clientMutationId, ownerUserId);

    const result = await syncOutbox(outbox, async () => {
      throw new Error("a current lease must not be sent twice");
    }, ownerUserId);

    expect(result).toEqual({ synced: 0, failed: 0 });
  });

  it("does not send anything without an authenticated owner scope", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);
    const send = vi.fn();

    await expect(syncOutbox(outbox, send)).resolves.toEqual({ synced: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("never sends another user's queued command", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, "other-user");
    const send = vi.fn();

    await expect(syncOutbox(outbox, send, ownerUserId)).resolves.toEqual({ synced: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});
