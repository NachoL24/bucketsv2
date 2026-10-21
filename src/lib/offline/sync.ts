import type { OutboxEntry, OutboxRepository } from "./outbox";

export type SyncResult = {
  synced: number;
  failed: number;
};

export type SendOfflineCommand = (entry: OutboxEntry) => Promise<void>;

export async function syncOutbox(
  outbox: OutboxRepository,
  send: SendOfflineCommand,
  ownerUserId?: string,
): Promise<SyncResult> {
  if (!ownerUserId?.trim()) return { synced: 0, failed: 0 };
  const owner = ownerUserId.trim();
  const entries = await outbox.pending(owner);
  let synced = 0;
  let failed = 0;

  for (const entry of entries) {
    const claimed = await outbox.claimForSync(entry.clientMutationId, owner);
    if (!claimed) continue;
    try {
      await send(claimed);
      await outbox.markSynced(claimed.clientMutationId, owner);
      synced += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error de sincronización";
      await outbox.markFailed(entry.clientMutationId, message, owner);
      failed += 1;
    }
  }

  return { synced, failed };
}
