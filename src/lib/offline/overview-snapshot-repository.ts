const SNAPSHOT_DB_NAME = "buckets-offline-overview-snapshot";
const SNAPSHOT_DB_VERSION = 1;
const SNAPSHOT_STORE_NAME = "overview-snapshots";
const LATEST_SNAPSHOT_KEY = "latest";

export type OfflineOverviewSnapshot = {
  version: string;
  capturedAt: string;
  payload: unknown;
};

export interface OverviewSnapshotRepository {
  save(snapshot: OfflineOverviewSnapshot): Promise<void>;
  latest(requiredVersion: string): Promise<OfflineOverviewSnapshot | undefined>;
}

export class MemoryOverviewSnapshotRepository implements OverviewSnapshotRepository {
  private snapshot: OfflineOverviewSnapshot | undefined;

  async save(snapshot: OfflineOverviewSnapshot): Promise<void> {
    this.snapshot = snapshot;
  }

  async latest(requiredVersion: string): Promise<OfflineOverviewSnapshot | undefined> {
    return this.snapshot?.version === requiredVersion ? this.snapshot : undefined;
  }
}

type StoredSnapshot = OfflineOverviewSnapshot & { id: typeof LATEST_SNAPSHOT_KEY };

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
  async save(snapshot: OfflineOverviewSnapshot): Promise<void> {
    const database = await openSnapshotDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(SNAPSHOT_STORE_NAME, "readwrite");
      transaction.objectStore(SNAPSHOT_STORE_NAME).put({
        id: LATEST_SNAPSHOT_KEY,
        ...snapshot,
      } satisfies StoredSnapshot);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Unable to save snapshot"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Unable to save snapshot"));
    });
  }

  async latest(requiredVersion: string): Promise<OfflineOverviewSnapshot | undefined> {
    const database = await openSnapshotDatabase();
    return new Promise((resolve, reject) => {
      const request = database
        .transaction(SNAPSHOT_STORE_NAME)
        .objectStore(SNAPSHOT_STORE_NAME)
        .get(LATEST_SNAPSHOT_KEY);
      request.onsuccess = () => {
        const snapshot = request.result as StoredSnapshot | undefined;
        resolve(snapshot?.version === requiredVersion ? snapshot : undefined);
      };
      request.onerror = () => reject(request.error ?? new Error("Unable to load snapshot"));
    });
  }
}
