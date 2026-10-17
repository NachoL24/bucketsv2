
import { type NotificationCandidate } from "@/lib/offline/notifications";

const INBOX_DB_NAME = "buckets-offline";
const INBOX_STORE_NAME = "notification-inbox";
const INBOX_DB_VERSION = 2;

// Terminal candidates retain derived metadata, never the original notification text.
function redactCompletedCandidate(candidate: NotificationCandidate): NotificationCandidate {
  if (candidate.status === "confirmed" || candidate.status === "ignored") {
    const redacted = { ...candidate };
    delete redacted.rawText;
    return redacted;
  }
  return { ...candidate };
}

export interface NotificationInboxRepository {
  save(candidate: NotificationCandidate): Promise<void>;
  listActionable(): Promise<NotificationCandidate[]>;
  updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ): Promise<void>;
}

export class MemoryNotificationInboxRepository implements NotificationInboxRepository {
  private readonly candidates = new Map<string, NotificationCandidate>();

  async save(candidate: NotificationCandidate): Promise<void> {
    this.candidates.set(candidate.id, redactCompletedCandidate(candidate));
  }

  async listActionable(): Promise<NotificationCandidate[]> {
    return [...this.candidates.values()]
      .filter((candidate) => candidate.status === "needs_review")
      .sort(
        (first, second) =>
          new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime(),
      );
  }

  async updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ): Promise<void> {
    const candidate = this.candidates.get(id);
    if (!candidate) throw new Error(`Notification candidate not found: ${id}`);
    this.candidates.set(id, redactCompletedCandidate({ ...candidate, status }));
  }
}

function openInboxDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(INBOX_DB_NAME, INBOX_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(INBOX_STORE_NAME)) {
        database.createObjectStore(INBOX_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

// Resolve writes only after commit: a successful request can still be rolled back.
async function withInboxTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, setResult: (result: T) => void) => void,
): Promise<T> {
  const database = await openInboxDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(INBOX_STORE_NAME, mode);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error("Notification inbox transaction aborted"));
      try {
        run(transaction.objectStore(INBOX_STORE_NAME), (value) => { result = value; });
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    database.close();
  }
}

export class IndexedDbNotificationInboxRepository implements NotificationInboxRepository {
  async save(candidate: NotificationCandidate): Promise<void> {
    await withInboxTransaction<void>("readwrite", (store) => {
      store.put(redactCompletedCandidate(candidate));
    });
  }

  async listActionable(): Promise<NotificationCandidate[]> {
    return withInboxTransaction<NotificationCandidate[]>("readwrite", (store, setResult) => {
      const actionable: NotificationCandidate[] = [];
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          setResult(actionable.sort(
            (first, second) =>
              new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime(),
          ));
          return;
        }
        const candidate = cursor.value as NotificationCandidate;
        if (candidate.status === "needs_review") actionable.push(candidate);
        // Also clean legacy terminal records without changing the shared DB version.
        if ((candidate.status === "confirmed" || candidate.status === "ignored") && "rawText" in candidate) {
          cursor.update(redactCompletedCandidate(candidate));
        }
        cursor.continue();
      };
    });
  }

  async updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ): Promise<void> {
    let missing = false;
    await withInboxTransaction<void>("readwrite", (store) => {
      const request = store.get(id);
      request.onsuccess = () => {
        const candidate = request.result as NotificationCandidate | undefined;
        if (!candidate) { missing = true; return; }
        store.put(redactCompletedCandidate({ ...candidate, status }));
      };
    });
    if (missing) throw new Error(`Notification candidate not found: ${id}`);
  }
}
