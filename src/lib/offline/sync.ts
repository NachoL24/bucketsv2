import type { OutboxEntry, OutboxRepository } from "./outbox";

export type SyncResult = {
  synced: number;
  failed: number;
};

export type SendOfflineCommand = (entry: OutboxEntry) => Promise<void>;

export async function syncOutbox(
  outbox: OutboxRepository,
  send: SendOfflineCommand,
): Promise<SyncResult> {
  const entries = await outbox.pending();
  let synced = 0;
  let failed = 0;

  for (const entry of entries) {
    await outbox.markSyncing(entry.clientMutationId);
    try {
      await send(entry);
      await outbox.markSynced(entry.clientMutationId);
      synced += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error de sincronización";
      await outbox.markFailed(entry.clientMutationId, message);
      failed += 1;
    }
  }

  return { synced, failed };
}
