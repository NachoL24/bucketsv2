export type OfflineMovementPayload = {
  type: string;
  [key: string]: unknown;
};

export type OutboxStatus = "pending" | "syncing" | "failed" | "synced";

export type OfflineMovementCommand = {
  clientMutationId: string;
  payload: OfflineMovementPayload;
  createdAt: string;
};

export type OutboxEntry = OfflineMovementCommand & {
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  updatedAt: string;
};

export const STALE_SYNCING_LEASE_MS = 30_000;

function isRetryable(entry: OutboxEntry, now = Date.now()): boolean {
  if (entry.status === "pending" || entry.status === "failed") return true;
  const updatedAt = Date.parse(entry.updatedAt);
  return entry.status === "syncing" && (!Number.isFinite(updatedAt) || updatedAt + STALE_SYNCING_LEASE_MS <= now);
}

export interface OutboxRepository {
  enqueue(command: OfflineMovementCommand): Promise<OutboxEntry>;
  pending(): Promise<OutboxEntry[]>;
  claimForSync(clientMutationId: string): Promise<OutboxEntry | undefined>;
  markSyncing(clientMutationId: string): Promise<void>;
  markFailed(clientMutationId: string, error: string): Promise<void>;
  markSynced(clientMutationId: string): Promise<void>;
}

function newEntry(command: OfflineMovementCommand): OutboxEntry {
  const now = new Date().toISOString();
  return {
    ...command,
    status: "pending",
    attempts: 0,
    updatedAt: now,
  };
}

export class MemoryOutboxRepository implements OutboxRepository {
  private readonly entries = new Map<string, OutboxEntry>();

  async enqueue(command: OfflineMovementCommand): Promise<OutboxEntry> {
    const existing = this.entries.get(command.clientMutationId);
    if (existing) return existing;
    const entry = newEntry(command);
    this.entries.set(entry.clientMutationId, entry);
    return entry;
  }

  async pending(): Promise<OutboxEntry[]> {
    const now = Date.now();
    return [...this.entries.values()]
      .filter((entry) => isRetryable(entry, now))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async claimForSync(clientMutationId: string): Promise<OutboxEntry | undefined> {
    const entry = this.entries.get(clientMutationId);
    if (!entry || !isRetryable(entry)) return undefined;
    entry.status = "syncing";
    entry.updatedAt = new Date().toISOString();
    return { ...entry };
  }

  async markSyncing(clientMutationId: string): Promise<void> {
    const entry = this.require(clientMutationId);
    entry.status = "syncing";
    entry.updatedAt = new Date().toISOString();
  }

  async markFailed(clientMutationId: string, error: string): Promise<void> {
    const entry = this.require(clientMutationId);
    entry.status = "failed";
    entry.attempts += 1;
    entry.lastError = error;
    entry.updatedAt = new Date().toISOString();
  }

  async markSynced(clientMutationId: string): Promise<void> {
    const entry = this.require(clientMutationId);
    entry.status = "synced";
    entry.lastError = undefined;
    entry.updatedAt = new Date().toISOString();
  }

  private require(clientMutationId: string): OutboxEntry {
    const entry = this.entries.get(clientMutationId);
    if (!entry) throw new Error(`Outbox command not found: ${clientMutationId}`);
    return entry;
  }
}

const DB_NAME = "buckets-offline";
const STORE_NAME = "movement-outbox";
const DB_VERSION = 1;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: "clientMutationId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

export class IndexedDbOutboxRepository implements OutboxRepository {
  async enqueue(command: OfflineMovementCommand): Promise<OutboxEntry> {
    const existing = await this.get(command.clientMutationId);
    if (existing) return existing;
    const entry = newEntry(command);
    await this.put(entry);
    return entry;
  }

  async pending(): Promise<OutboxEntry[]> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        const now = Date.now();
        const entries = (request.result as OutboxEntry[])
          .filter((entry) => isRetryable(entry, now))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(entries);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async claimForSync(clientMutationId: string): Promise<OutboxEntry | undefined> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(clientMutationId);
      let claimed: OutboxEntry | undefined;

      request.onsuccess = () => {
        const entry = request.result as OutboxEntry | undefined;
        if (!entry || !isRetryable(entry)) return;
        entry.status = "syncing";
        entry.updatedAt = new Date().toISOString();
        claimed = entry;
        store.put(entry);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(claimed);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async markSyncing(clientMutationId: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "syncing";
    });
  }

  async markFailed(clientMutationId: string, error: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "failed";
      entry.attempts += 1;
      entry.lastError = error;
    });
  }

  async markSynced(clientMutationId: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "synced";
      delete entry.lastError;
    });
  }

  private async get(clientMutationId: string): Promise<OutboxEntry | undefined> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).get(clientMutationId);
      request.onsuccess = () => resolve(request.result as OutboxEntry | undefined);
      request.onerror = () => reject(request.error);
    });
  }

  private async put(entry: OutboxEntry): Promise<void> {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(entry);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  private async update(
    clientMutationId: string,
    mutate: (entry: OutboxEntry) => void,
  ): Promise<void> {
    const entry = await this.get(clientMutationId);
    if (!entry) throw new Error(`Outbox command not found: ${clientMutationId}`);
    mutate(entry);
    entry.updatedAt = new Date().toISOString();
    await this.put(entry);
  }
}
