
import { type NotificationCandidate } from "@/lib/offline/notifications";
import { canRetainNotificationText, notificationTextProtection, type NotificationTextProtection } from "./notification-text-protection";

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
  constructor(private readonly protection: NotificationTextProtection = notificationTextProtection) {}

  async save(candidate: NotificationCandidate): Promise<void> {
    const { rawText, ...metadata } = redactCompletedCandidate(candidate);
    const stored: StoredCandidate = { ...metadata };
    if (rawText && canRetainNotificationText(candidate.occurredAt)) {
      const ciphertext = await this.protection.seal(candidate.id, rawText);
      if (ciphertext) stored.rawTextCiphertext = ciphertext;
    }
    await withInboxTransaction<void>("readwrite", (store) => {
      const request = store.get(candidate.id);
      request.onsuccess = () => {
        const existing = request.result as StoredCandidate | undefined;
        // Native acknowledgement can fail after IDB commits. Re-reading that
        // notification must not resurrect a candidate already reviewed.
        if (existing && (existing.status === "confirmed" || existing.status === "ignored")) {
          store.put(sanitizeStoredCandidate(existing));
        } else {
          const status = existing?.status === "deferred" && stored.status === "needs_review" ? "deferred" : stored.status;
          store.put(sanitizeStoredCandidate({ ...stored, status }));
        }
      };
    });
  }

  async listActionable(): Promise<NotificationCandidate[]> {
    const stored = await withInboxTransaction<StoredCandidate[]>("readwrite", (store, setResult) => {
      const actionable: StoredCandidate[] = [];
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
        const original = cursor.value as StoredCandidate;
        const candidate = sanitizeStoredCandidate(original);
        if (candidate.status === "needs_review") actionable.push(candidate);
        // Remove legacy plaintext, including pending rows; do not leave a
        // plaintext migration copy while awaiting asynchronous native crypto.
        if ("rawText" in original || original.rawTextCiphertext !== candidate.rawTextCiphertext) {
          cursor.update(candidate);
        }
        cursor.continue();
      };
    });
    return Promise.all(stored.map(async ({ rawTextCiphertext, ...candidate }) => {
      if (!rawTextCiphertext || !canRetainNotificationText(candidate.occurredAt)) return candidate;
      try {
        const rawText = await this.protection.open(candidate.id, rawTextCiphertext);
        return { ...candidate, rawText };
      } catch {
        // A temporarily unavailable key must not block derived-field review or
        // cause a plaintext fallback. Keep the ciphertext for a later retry.
        return candidate;
      }
    }));
  }

  async updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ): Promise<void> {
    let missing = false;
    await withInboxTransaction<void>("readwrite", (store) => {
      const request = store.get(id);
      request.onsuccess = () => {
        const candidate = request.result as StoredCandidate | undefined;
        if (!candidate) { missing = true; return; }
        store.put(sanitizeStoredCandidate({ ...candidate, status }));
      };
    });
    if (missing) throw new Error(`Notification candidate not found: ${id}`);
  }
}

type StoredCandidate = NotificationCandidate & { rawTextCiphertext?: string };

function sanitizeStoredCandidate(candidate: StoredCandidate): StoredCandidate {
  const sanitized = { ...candidate };
  delete sanitized.rawText;
  if (candidate.status === "confirmed" || candidate.status === "ignored" || !canRetainNotificationText(candidate.occurredAt)) {
    delete sanitized.rawTextCiphertext;
  }
  return sanitized;
}
