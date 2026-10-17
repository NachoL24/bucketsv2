const SNAPSHOT_DB_NAME = "buckets-offline-overview-snapshot";
const SNAPSHOT_DB_VERSION = 1;
const SNAPSHOT_STORE_NAME = "overview-snapshots";

export type OfflineOverviewSnapshot = {
  userId: string;
  version: string;
  capturedAt: string;
  payload: unknown;
};

export interface OverviewSnapshotRepository {
  save(snapshot: OfflineOverviewSnapshot): Promise<void>;
  latest(requiredVersion: string, userId: string): Promise<OfflineOverviewSnapshot | undefined>;
}

function requireUserId(userId: string | undefined): string {
  if (!userId) throw new Error("Overview snapshots require an authenticated user identity");
  return userId;
}

export class MemoryOverviewSnapshotRepository implements OverviewSnapshotRepository {
  private snapshots = new Map<string, OfflineOverviewSnapshot>();

  async save(snapshot: OfflineOverviewSnapshot): Promise<void> {
    this.snapshots.set(requireUserId(snapshot.userId), snapshot);
  }

  async latest(requiredVersion: string, userId: string): Promise<OfflineOverviewSnapshot | undefined> {
    const snapshot = this.snapshots.get(requireUserId(userId));
    return snapshot?.version === requiredVersion ? snapshot : undefined;
  }
}

type StoredSnapshot = OfflineOverviewSnapshot & { id: string };

function snapshotKey(userId: string): string {
  return `user:${requireUserId(userId)}`;
}

function openSnapshotDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SNAPSHOT_DB_NAME, SNAPSHOT_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOT_STORE_NAME)) {
        database.createObjectStore(SNAPSHOT_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

export class IndexedDbOverviewSnapshotRepository implements OverviewSnapshotRepository {
  async remove(userId: string): Promise<void> {
    const database = await openSnapshotDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(SNAPSHOT_STORE_NAME, "readwrite");
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error ?? new Error("Unable to remove snapshot"));
        transaction.objectStore(SNAPSHOT_STORE_NAME).delete(snapshotKey(userId));
      });
    } finally { database.close(); }
  }

  async save(snapshot: OfflineOverviewSnapshot): Promise<void> {
    requireUserId(snapshot.userId);
    const database = await openSnapshotDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(SNAPSHOT_STORE_NAME, "readwrite");
      transaction.objectStore(SNAPSHOT_STORE_NAME).put({
        id: snapshotKey(snapshot.userId),
        ...snapshot,
      } satisfies StoredSnapshot);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Unable to save snapshot"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Unable to save snapshot"));
    });
  }

  async latest(requiredVersion: string, userId: string): Promise<OfflineOverviewSnapshot | undefined> {
    const database = await openSnapshotDatabase();
    return new Promise((resolve, reject) => {
      const request = database
        .transaction(SNAPSHOT_STORE_NAME)
        .objectStore(SNAPSHOT_STORE_NAME)
        .get(snapshotKey(userId));
      request.onsuccess = () => {
        const snapshot = request.result as StoredSnapshot | undefined;
        resolve(snapshot?.version === requiredVersion && snapshot.userId === userId ? snapshot : undefined);
      };
      request.onerror = () => reject(request.error ?? new Error("Unable to load snapshot"));
    });
  }
}
