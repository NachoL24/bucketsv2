import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";

import {
  IndexedDbOutboxRepository,
  MemoryOutboxRepository,
  type OfflineMovementCommand,
} from "@/lib/offline/outbox";

const command: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000001",
  payload: {
    type: "income",
    accountToId: "00000000-0000-0000-0000-000000000002",
    amountTo: "1000",
    description: "Offline",
  },
  createdAt: "2026-09-02T00:00:00.000Z",
};
const ownerUserId = "test-user";

describe("offline outbox", () => {
  it("persists a command as pending and returns it in FIFO order", async () => {
    const outbox = new MemoryOutboxRepository();

    await outbox.enqueue(command, ownerUserId);

    await expect(outbox.pending(ownerUserId)).resolves.toEqual([
      expect.objectContaining({
        clientMutationId: command.clientMutationId,
        status: "pending",
        attempts: 0,
      }),
    ]);
  });

  it("keeps the command retryable after a failed sync", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);

    await outbox.markFailed(command.clientMutationId, "Network unavailable", ownerUserId);

    await expect(outbox.pending(ownerUserId)).resolves.toEqual([
      expect.objectContaining({
        status: "failed",
        lastError: "Network unavailable",
        attempts: 1,
      }),
    ]);
  });

  it("does not enqueue the same client mutation twice", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, ownerUserId);
    await outbox.enqueue(command, ownerUserId);

    await expect(outbox.pending(ownerUserId)).resolves.toHaveLength(1);
  });

  it("isolates pending commands by the validated owner user id", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, "user-a");

    await expect(outbox.pending("user-a")).resolves.toEqual([
      expect.objectContaining({ clientMutationId: command.clientMutationId }),
    ]);
    await expect(outbox.pending("user-b")).resolves.toEqual([]);
  });

  it("does not let another user claim or mutate a queued command", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command, "user-a");

    await expect(outbox.claimForSync(command.clientMutationId, "user-b")).resolves.toBeUndefined();
    await expect(outbox.markSynced(command.clientMutationId, "user-b")).rejects.toThrow(/not found/i);
    await expect(outbox.pending("user-a")).resolves.toEqual([
      expect.objectContaining({ status: "pending" }),
    ]);
  });

  it("rejects blank owner ids for scoped writes", async () => {
    const outbox = new MemoryOutboxRepository();

    await expect(outbox.enqueue(command, "  ")).rejects.toThrow(/owner/i);
  });

  it("quarantines version-one IndexedDB entries during migration", async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("buckets-offline");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Database deletion was blocked"));
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("buckets-offline", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("movement-outbox", { keyPath: "clientMutationId" });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction("movement-outbox", "readwrite")!;
        transaction.objectStore("movement-outbox").add({
          ...command,
          status: "pending",
          attempts: 0,
          updatedAt: new Date().toISOString(),
        });
        transaction.oncomplete = () => {
          request.result.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });

    const outbox = new IndexedDbOutboxRepository();
    await expect(outbox.pending("user-a")).resolves.toEqual([]);
    await expect(outbox.quarantinedCount()).resolves.toBe(1);
  });
});
