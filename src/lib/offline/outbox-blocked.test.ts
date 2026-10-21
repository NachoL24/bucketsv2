import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { IndexedDbOutboxRepository, type OfflineMovementCommand } from "@/lib/offline/outbox";

const databaseName = "buckets-offline";
const command: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000201",
  payload: { type: "income", amountTo: "75" },
  createdAt: "2026-10-19T12:00:00.000Z",
};

function delay(milliseconds: number) {
  return new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), milliseconds));
}

describe("IndexedDbOutboxRepository blocked upgrades", () => {
  it("rejects a blocked v1 upgrade, retries after the old tab closes, and quarantines legacy rows", async () => {
    const legacyConnection = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("movement-outbox", { keyPath: "clientMutationId" });
        store.put({ ...command, status: "pending", attempts: 0, updatedAt: command.createdAt });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const outbox = new IndexedDbOutboxRepository();
    const firstAttempt = outbox.pending("upgrade-user");
    const firstResult = await Promise.race([
      firstAttempt.then(() => "opened" as const, (error: unknown) => error),
      delay(75),
    ]);

    expect(firstResult).toBeInstanceOf(Error);
    expect(firstResult).toHaveProperty("message", expect.stringMatching(/blocked|retry/i));
    legacyConnection.close();
    await firstAttempt.catch(() => undefined);

    await expect(outbox.pending("upgrade-user")).resolves.toEqual([]);
    await expect(outbox.quarantinedCount()).resolves.toBe(1);

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 3);
      const timeout = setTimeout(() => reject(new Error("Version-change connection did not close")), 250);
      request.onblocked = () => {
        clearTimeout(timeout);
        reject(new Error("Outbox connection remained open after version change"));
      };
      request.onerror = () => {
        clearTimeout(timeout);
        reject(request.error);
      };
      request.onsuccess = () => {
        clearTimeout(timeout);
        request.result.close();
        resolve();
      };
    });
  });
});
