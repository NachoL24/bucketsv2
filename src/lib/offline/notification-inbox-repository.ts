
import { type NotificationCandidate } from "@/lib/offline/notifications";

const INBOX_DB_NAME = "buckets-offline";
const INBOX_STORE_NAME = "notification-inbox";
const INBOX_DB_VERSION = 2;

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
    this.candidates.set(candidate.id, candidate);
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
    candidate.status = status;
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

export class IndexedDbNotificationInboxRepository implements NotificationInboxRepository {
  async save(candidate: NotificationCandidate): Promise<void> {
    const database = await openInboxDatabase();
    await new Promise<void>((resolve, reject) => {
      const request = database
        .transaction(INBOX_STORE_NAME, "readwrite")
        .objectStore(INBOX_STORE_NAME)
        .put(candidate);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async listActionable(): Promise<NotificationCandidate[]> {
    const database = await openInboxDatabase();
    return new Promise((resolve, reject) => {
      const request = database
        .transaction(INBOX_STORE_NAME)
        .objectStore(INBOX_STORE_NAME)
        .getAll();
      request.onsuccess = () => {
        resolve(
          (request.result as NotificationCandidate[])
            .filter((candidate) => candidate.status === "needs_review")
            .sort(
              (first, second) =>
                new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime(),
            ),
        );
      };
      request.onerror = () => reject(request.error);
    });
  }

  async updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ): Promise<void> {
    const database = await openInboxDatabase();
    const candidate = await new Promise<NotificationCandidate>((resolve, reject) => {
      const request = database.transaction(INBOX_STORE_NAME).objectStore(INBOX_STORE_NAME).get(id);
      request.onsuccess = () => {
        if (!request.result) reject(new Error(`Notification candidate not found: ${id}`));
        else resolve(request.result as NotificationCandidate);
      };
      request.onerror = () => reject(request.error);
    });
    candidate.status = status;
    await this.save(candidate);
  }
}
