import { describe, expect, it } from "vitest";

import {
  MemoryOutboxRepository,
  type OfflineMovementCommand,
} from "@/lib/offline/outbox";

const command: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000001",
  type: "income",
  payload: {
    type: "income",
    accountToId: "00000000-0000-0000-0000-000000000002",
    amountTo: "1000",
    description: "Offline",
  },
  createdAt: "2026-09-02T00:00:00.000Z",
};

describe("offline outbox", () => {
  it("persists a command as pending and returns it in FIFO order", async () => {
    const outbox = new MemoryOutboxRepository();

    await outbox.enqueue(command);

    await expect(outbox.pending()).resolves.toEqual([
      expect.objectContaining({
        clientMutationId: command.clientMutationId,
        status: "pending",
        attempts: 0,
      }),
    ]);
  });

  it("keeps the command retryable after a failed sync", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);

    await outbox.markFailed(command.clientMutationId, "Network unavailable");

    await expect(outbox.pending()).resolves.toEqual([
      expect.objectContaining({
        status: "failed",
        lastError: "Network unavailable",
        attempts: 1,
      }),
    ]);
  });

  it("does not enqueue the same client mutation twice", async () => {
    const outbox = new MemoryOutboxRepository();
    await outbox.enqueue(command);
    await outbox.enqueue(command);

    await expect(outbox.pending()).resolves.toHaveLength(1);
  });
});
