import { describe, expect, it } from "vitest";

import { MemoryOutboxRepository, type OfflineMovementCommand } from "@/lib/offline/outbox";
import { syncOutbox } from "@/lib/offline/sync";

const command: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000011",
  payload: { type: "income", amountTo: "1000" },
  createdAt: "2026-09-02T00:00:00.000Z",
};

describe("offline sync", () => {
  it("sends pending commands in FIFO order and marks them synced", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);
    const sent: string[] = [];

    const result = await syncOutbox(outbox, async (entry) => {
      sent.push(entry.clientMutationId);
    });

    expect(sent).toEqual([command.clientMutationId]);
    expect(result).toEqual({ synced: 1, failed: 0 });
    await expect(outbox.pending()).resolves.toHaveLength(0);
  });

  it("keeps failed commands retryable and reports the failure", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);

    const result = await syncOutbox(outbox, async () => {
      throw new Error("Network unavailable");
    });

    expect(result).toEqual({ synced: 0, failed: 1 });
    await expect(outbox.pending()).resolves.toEqual([
      expect.objectContaining({ status: "failed", attempts: 1 }),
    ]);
  });
});
