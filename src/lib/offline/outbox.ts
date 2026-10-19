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
  /** User who authenticated the command. Legacy entries use the quarantine sentinel. */
  ownerUserId: string;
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
  enqueue(command: OfflineMovementCommand, ownerUserId: string): Promise<OutboxEntry>;
  pending(ownerUserId: string): Promise<OutboxEntry[]>;
  claimForSync(clientMutationId: string, ownerUserId: string): Promise<OutboxEntry | undefined>;
  markSyncing(clientMutationId: string, ownerUserId: string): Promise<void>;
  markFailed(clientMutationId: string, error: string, ownerUserId: string): Promise<void>;
  markSynced(clientMutationId: string, ownerUserId: string): Promise<void>;
  quarantinedCount(): Promise<number>;
}

const LEGACY_OWNER = "__quarantined_legacy__";
const keyFor = (clientMutationId: string, ownerUserId: string) => `${ownerUserId}\u0000${clientMutationId}`;

function validateOwner(ownerUserId: string): string {
  const normalized = ownerUserId.trim();
  if (!normalized || normalized.length > 256 || /[\u0000-\u001f]/.test(normalized)) {
    throw new Error("A valid outbox owner user id is required.");
  }
  return normalized;
}

function newEntry(command: OfflineMovementCommand, ownerUserId: string): OutboxEntry {
  const now = new Date().toISOString();
  return {
    ...command,
    ownerUserId,
    status: "pending",
    attempts: 0,
    updatedAt: now,
  };
}

export class MemoryOutboxRepository implements OutboxRepository {
  private readonly entries = new Map<string, OutboxEntry>();

  async enqueue(command: OfflineMovementCommand, ownerUserId: string): Promise<OutboxEntry> {
    const owner = validateOwner(ownerUserId);
    const key = keyFor(command.clientMutationId, owner);
    const existing = this.entries.get(key);
    if (existing) return existing;
    const entry = newEntry(command, owner);
    this.entries.set(key, entry);
    return entry;
  }

  async pending(ownerUserId: string): Promise<OutboxEntry[]> {
    const owner = validateOwner(ownerUserId);
    const now = Date.now();
    return [...this.entries.values()]
      .filter((entry) => entry.ownerUserId === owner && isRetryable(entry, now))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async claimForSync(clientMutationId: string, ownerUserId: string): Promise<OutboxEntry | undefined> {
    const owner = validateOwner(ownerUserId);
    const entry = this.entries.get(keyFor(clientMutationId, owner));
    if (!entry || !isRetryable(entry)) return undefined;
    entry.status = "syncing";
    entry.updatedAt = new Date().toISOString();
    return { ...entry };
  }

  async markSyncing(clientMutationId: string, ownerUserId: string): Promise<void> {
    const entry = this.require(clientMutationId, ownerUserId);
    entry.status = "syncing";
    entry.updatedAt = new Date().toISOString();
  }

  async markFailed(clientMutationId: string, error: string, ownerUserId: string): Promise<void> {
    const entry = this.require(clientMutationId, ownerUserId);
    entry.status = "failed";
    entry.attempts += 1;
    entry.lastError = error;
    entry.updatedAt = new Date().toISOString();
  }

  async markSynced(clientMutationId: string, ownerUserId: string): Promise<void> {
    const entry = this.require(clientMutationId, ownerUserId);
    entry.status = "synced";
    entry.lastError = undefined;
    entry.updatedAt = new Date().toISOString();
  }

  async quarantinedCount(): Promise<number> {
    return [...this.entries.values()].filter((entry) => entry.ownerUserId === LEGACY_OWNER).length;
  }

  private require(clientMutationId: string, ownerUserId: string): OutboxEntry {
    const entry = this.entries.get(keyFor(clientMutationId, validateOwner(ownerUserId)));
    if (!entry) throw new Error(`Outbox command not found: ${clientMutationId}`);
    return entry;
  }
}

const DB_NAME = "buckets-offline";
const STORE_NAME = "movement-outbox";
const DB_VERSION = 2;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      if (settled) {
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      const transaction = request.transaction!;
      if (db.objectStoreNames.contains(STORE_NAME)) {
        const previous = transaction.objectStore(STORE_NAME);
        const migration = previous.getAll();
        migration.onsuccess = () => {
          const legacy = migration.result as OutboxEntry[];
          db.deleteObjectStore(STORE_NAME);
          const store = db.createObjectStore(STORE_NAME, {
            keyPath: ["ownerUserId", "clientMutationId"],
          });
          for (const entry of legacy) {
            store.put({ ...entry, ownerUserId: LEGACY_OWNER });
          }
        };
      } else {
        db.createObjectStore(STORE_NAME, {
          keyPath: ["ownerUserId", "clientMutationId"],
        });
      }
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Offline outbox upgrade is blocked by another open tab. Close other tabs and retry."));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      resolve(db);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error("IndexedDB unavailable"));
    };
  });
}

export class IndexedDbOutboxRepository implements OutboxRepository {
  async enqueue(command: OfflineMovementCommand, ownerUserId: string): Promise<OutboxEntry> {
    const owner = validateOwner(ownerUserId);
    const existing = await this.get(command.clientMutationId, owner);
    if (existing) return existing;
    const entry = newEntry(command, owner);
    await this.put(entry);
    return entry;
  }

  async pending(ownerUserId: string): Promise<OutboxEntry[]> {
    const owner = validateOwner(ownerUserId);
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        const now = Date.now();
        const entries = (request.result as OutboxEntry[])
          .filter((entry) => entry.ownerUserId === owner && isRetryable(entry, now))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(entries);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async claimForSync(clientMutationId: string, ownerUserId: string): Promise<OutboxEntry | undefined> {
    const owner = validateOwner(ownerUserId);
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get([owner, clientMutationId]);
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

  async markSyncing(clientMutationId: string, ownerUserId: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "syncing";
    }, ownerUserId);
  }

  async markFailed(clientMutationId: string, error: string, ownerUserId: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "failed";
      entry.attempts += 1;
      entry.lastError = error;
    }, ownerUserId);
  }

  async markSynced(clientMutationId: string, ownerUserId: string): Promise<void> {
    await this.update(clientMutationId, (entry) => {
      entry.status = "synced";
      delete entry.lastError;
    }, ownerUserId);
  }

  async quarantinedCount(): Promise<number> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(
        (request.result as OutboxEntry[]).filter((entry) => entry.ownerUserId === LEGACY_OWNER).length,
      );
      request.onerror = () => reject(request.error);
    });
  }

  private async get(clientMutationId: string, ownerUserId: string): Promise<OutboxEntry | undefined> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).get([ownerUserId, clientMutationId]);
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
    ownerUserId: string,
  ): Promise<void> {
    const owner = validateOwner(ownerUserId);
    const entry = await this.get(clientMutationId, owner);
    if (!entry) throw new Error(`Outbox command not found: ${clientMutationId}`);
    mutate(entry);
    entry.updatedAt = new Date().toISOString();
    await this.put(entry);
  }
}
