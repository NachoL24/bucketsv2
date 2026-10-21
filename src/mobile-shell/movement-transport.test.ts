import { describe, expect, it, vi } from "vitest";

import type { MovementFeatureClient } from "@/features/movements/transport";
import { MemoryOutboxRepository } from "@/lib/offline/outbox";
import { createNativeMovementTransport } from "./movement-transport";

const command = {
  type: "income" as const,
  accountToId: "account-1",
  amountTo: "125.50",
  clientMutationId: "00000000-0000-4000-8000-000000000111",
};

describe("native movement transport", () => {
  it("submits a mobile-origin command through the authenticated client", async () => {
    const client = {
      create: vi.fn().mockResolvedValue({ id: "movement-1" }),
      previewRules: vi.fn(),
    } as unknown as MovementFeatureClient;
    const transport = createNativeMovementTransport({
      client,
      outbox: new MemoryOutboxRepository(),
      ownerUserId: "user-1",
      isCapacitor: () => true,
      isOnline: () => true,
    });

    await expect(transport.create(command)).resolves.toBe("saved");
    expect(client.create).toHaveBeenCalledWith({ ...command, origin: "mobile" });
  });

  it("queues network failures for the authenticated owner without changing the mutation id", async () => {
    const client = {
      create: vi.fn().mockRejectedValue(new Error("Failed to fetch")),
      previewRules: vi.fn(),
    } as unknown as MovementFeatureClient;
    const outbox = new MemoryOutboxRepository();
    const transport = createNativeMovementTransport({
      client,
      outbox,
      ownerUserId: "user-1",
      isCapacitor: () => true,
      isOnline: () => true,
    });

    await expect(transport.create(command)).resolves.toBe("queued");
    await expect(outbox.pending("user-1")).resolves.toEqual([
      expect.objectContaining({
        clientMutationId: command.clientMutationId,
        ownerUserId: "user-1",
        payload: { ...command, origin: "mobile" },
      }),
    ]);
    await expect(outbox.pending("user-2")).resolves.toEqual([]);
  });

  it("does not queue business-rule errors or report a false save", async () => {
    const error = new Error("Regla pendiente de revisión");
    const client = {
      create: vi.fn().mockRejectedValue(error),
      previewRules: vi.fn(),
    } as unknown as MovementFeatureClient;
    const outbox = new MemoryOutboxRepository();
    const transport = createNativeMovementTransport({
      client,
      outbox,
      ownerUserId: "user-1",
      isCapacitor: () => true,
      isOnline: () => true,
    });

    await expect(transport.create(command)).rejects.toBe(error);
    await expect(outbox.pending("user-1")).resolves.toEqual([]);
  });
});
