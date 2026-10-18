import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  IndexedDbNotificationInboxRepository,
  MemoryNotificationInboxRepository,
  type NotificationInboxRepository,
} from "./notification-inbox-repository";
import type { NotificationCandidate } from "./notifications";
import { NOTIFICATION_TEXT_TTL_MS, type NotificationTextProtection } from "./notification-text-protection";

const key = crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const protection: NotificationTextProtection = {
  async seal(id, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await key, new TextEncoder().encode(text));
    return `${Buffer.from(iv).toString("base64")}.${Buffer.from(encrypted).toString("base64")}`;
  },
  async open(id, ciphertext) {
    const [iv, value] = ciphertext.split(".");
    const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(iv, "base64"), additionalData: new TextEncoder().encode(id) }, await key, Buffer.from(value, "base64"));
    return new TextDecoder().decode(text);
  },
};
const createIndexedInbox = () => new IndexedDbNotificationInboxRepository(protection);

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

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-02T12:00:00.000Z"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

for (const [name, create] of [
  ["memory", () => new MemoryNotificationInboxRepository()],
  ["IndexedDB", createIndexedInbox],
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
  it("removes all legacy plaintext while preserving encrypted reviewable text and derived fields", async () => {
    const inbox = createIndexedInbox();
    await inbox.save(candidate());
    for (const status of ["confirmed", "ignored", "deferred"] as const) {
      await rawStore("readwrite", (store) => store.put({ ...candidate(), id: status, status }));
    }
    await expect(inbox.listActionable()).resolves.toEqual([candidate()]);
    const stored = await rawStore<NotificationCandidate[]>("readonly", (store) => store.getAll());
    for (const row of stored) {
      expect(row).not.toHaveProperty("rawText");
      if (row.id === candidate().id) expect(row).toHaveProperty("rawTextCiphertext");
      else expect(row).not.toHaveProperty("rawTextCiphertext");
      expect(row.amount).toBe(candidate().amount);
    }
    await inbox.listActionable();
    await expect(rawStore("readonly", (store) => store.getAll())).resolves.toEqual(stored);
  });

  it.each(["confirmed", "ignored"] as const)("rolls back status and text together if %s transaction aborts", async (status) => {
    const inbox = createIndexedInbox();
    await inbox.save(candidate());
    const before = await rawStore("readonly", (store) => store.get(candidate().id));
    const originalPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const request = originalPut.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    });
    await expect(inbox.updateStatus(candidate().id, status)).rejects.toThrow("transaction aborted");
    await expect(rawStore("readonly", (store) => store.get(candidate().id))).resolves.toEqual(before);
    await inbox.updateStatus(candidate().id, status);
    const stored = await rawStore<NotificationCandidate>("readonly", (store) => store.get(candidate().id));
    expect(stored.status).toBe(status);
    expect(stored).not.toHaveProperty("rawText");
    expect(stored).not.toHaveProperty("rawTextCiphertext");
  });

  it("persists ciphertext across reopening, never plaintext, and expires it after seven days", async () => {
    await createIndexedInbox().save(candidate());
    const before = await rawStore("readonly", (store) => store.get(candidate().id));
    expect(JSON.stringify(before)).not.toContain("PRIVATE-123");
    await expect(createIndexedInbox().listActionable()).resolves.toEqual([candidate()]);
    vi.setSystemTime(Date.now() + NOTIFICATION_TEXT_TTL_MS);
    const [expired] = await createIndexedInbox().listActionable();
    expect(expired).toMatchObject({ id: candidate().id, amount: "10000", status: "needs_review" });
    expect(expired).not.toHaveProperty("rawText");
    const after = await rawStore("readonly", (store) => store.get(candidate().id));
    expect(after).not.toHaveProperty("rawTextCiphertext");
  });

  it("also expires deferred ciphertext and never restores text when reopening", async () => {
    const inbox = createIndexedInbox();
    await inbox.save(candidate());
    await inbox.updateStatus(candidate().id, "deferred");
    vi.setSystemTime(Date.now() + NOTIFICATION_TEXT_TTL_MS);
    await inbox.listActionable();
    expect(await rawStore("readonly", (store) => store.get(candidate().id))).not.toHaveProperty("rawTextCiphertext");
    await inbox.updateStatus(candidate().id, "needs_review");
    expect((await inbox.listActionable())[0]).not.toHaveProperty("rawText");
  });

  it("does not persist anything if sealing fails, and keeps ciphertext if opening temporarily fails", async () => {
    const failing = new IndexedDbNotificationInboxRepository({ ...protection, seal: async () => { throw new Error("key unavailable"); } });
    await expect(failing.save(candidate())).rejects.toThrow("key unavailable");
    await expect(failing.listActionable()).resolves.toEqual([]);
    await createIndexedInbox().save(candidate());
    const locked = new IndexedDbNotificationInboxRepository({ ...protection, open: async () => { throw new Error("key locked"); } });
    expect((await locked.listActionable())[0]).not.toHaveProperty("rawText");
    expect(await rawStore("readonly", (store) => store.get(candidate().id))).toHaveProperty("rawTextCiphertext");
    await expect(createIndexedInbox().listActionable()).resolves.toEqual([candidate()]);
  });

  it.each(["confirmed", "ignored", "deferred"] as const)("keeps %s status if a native acknowledgement is retried", async (status) => {
    const inbox = createIndexedInbox();
    await inbox.save(candidate());
    await inbox.updateStatus(candidate().id, status);
    await inbox.save(candidate());
    await expect(inbox.listActionable()).resolves.toEqual([]);
    expect(await rawStore("readonly", (store) => store.get(candidate().id))).toMatchObject({ status });
  });

  it("never persists raw text in a browser without protected native storage", async () => {
    const inbox = new IndexedDbNotificationInboxRepository();
    await inbox.save(candidate());
    const [stored] = await inbox.listActionable();
    expect(stored).not.toHaveProperty("rawText");
    expect(await rawStore("readonly", (store) => store.get(candidate().id))).not.toHaveProperty("rawTextCiphertext");
    expect(stored.amount).toBe("10000");
  });
});
