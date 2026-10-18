import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  IndexedDbNotificationInboxRepository,
  MemoryNotificationInboxRepository,
  type NotificationInboxRepository,
} from "./notification-inbox-repository";
import type { NotificationCandidate } from "./notifications";

const candidate = (): NotificationCandidate => ({
  id: "synthetic-notification",
  source: "Google Pay",
  sources: ["Google Pay", "Galicia"],
  amount: "10000",
  currency: "ARS",
  occurredAt: "2026-09-02T12:00:00.000Z",
  rawText: "Synthetic purchase $10.000 reference PRIVATE-123",
  status: "needs_review",
});

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

for (const [name, create] of [
  ["memory", () => new MemoryNotificationInboxRepository()],
  ["IndexedDB", () => new IndexedDbNotificationInboxRepository()],
] as const) {
  describe(`${name} notification retention`, () => {
    it.each(["confirmed", "ignored"] as const)("removes raw text on %s and keeps derived metadata", async (status) => {
      const inbox: NotificationInboxRepository = create();
      const original = candidate();
      await inbox.save(original);
      await inbox.updateStatus(original.id, status);
      await expect(inbox.listActionable()).resolves.toEqual([]);
      // Even reopening a completed candidate cannot recover the original text.
      await inbox.updateStatus(original.id, "needs_review");
      const [stored] = await inbox.listActionable();
      expect(stored).not.toHaveProperty("rawText");
      expect(stored).toMatchObject({
        id: original.id, sources: original.sources, amount: original.amount,
        currency: original.currency, occurredAt: original.occurredAt,
      });
      expect(original.rawText).toContain("PRIVATE-123");
      expect(original.status).toBe("needs_review");
    });

    it.each(["confirmed", "ignored"] as const)("redacts direct saves of %s candidates", async (status) => {
      const inbox = create();
      await inbox.save({ ...candidate(), status });
      await inbox.updateStatus(candidate().id, "needs_review");
      const [stored] = await inbox.listActionable();
      expect(stored).not.toHaveProperty("rawText");
    });

    it("retains text while pending or deferred and rejects missing updates", async () => {
      const inbox = create();
      await inbox.save(candidate());
      await expect(inbox.listActionable()).resolves.toEqual([candidate()]);
      await inbox.updateStatus(candidate().id, "deferred");
      await inbox.updateStatus(candidate().id, "needs_review");
      await expect(inbox.updateStatus("missing", "confirmed")).rejects.toThrow("not found");
      await expect(inbox.listActionable()).resolves.toEqual([candidate()]);
    });
  });
}

async function rawStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("buckets-offline", 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction("notification-inbox", mode);
      const request = operation(transaction.objectStore("notification-inbox"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

describe("IndexedDB persistence", () => {
  it("cleans legacy completed records on inbox load, preserving reviewable records", async () => {
    const inbox = new IndexedDbNotificationInboxRepository();
    await inbox.save(candidate());
    for (const status of ["confirmed", "ignored", "deferred"] as const) {
      await rawStore("readwrite", (store) => store.put({ ...candidate(), id: status, status }));
    }
    await expect(inbox.listActionable()).resolves.toEqual([candidate()]);
    const stored = await rawStore<NotificationCandidate[]>("readonly", (store) => store.getAll());
    for (const row of stored) {
      if (row.status === "confirmed" || row.status === "ignored") expect(row).not.toHaveProperty("rawText");
      else expect(row.rawText).toBe(candidate().rawText);
    }
    await inbox.listActionable();
    await expect(rawStore("readonly", (store) => store.getAll())).resolves.toEqual(stored);
  });

  it.each(["confirmed", "ignored"] as const)("rolls back status and text together if %s transaction aborts", async (status) => {
    const inbox = new IndexedDbNotificationInboxRepository();
    await inbox.save(candidate());
    const originalPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const request = originalPut.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    });
    await expect(inbox.updateStatus(candidate().id, status)).rejects.toThrow("transaction aborted");
    await expect(rawStore("readonly", (store) => store.get(candidate().id))).resolves.toEqual(candidate());
    await inbox.updateStatus(candidate().id, status);
    const stored = await rawStore<NotificationCandidate>("readonly", (store) => store.get(candidate().id));
    expect(stored.status).toBe(status);
    expect(stored).not.toHaveProperty("rawText");
  });
});
