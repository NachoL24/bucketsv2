import type { MovementCommandTransport } from "@/features/movements/shared-form";
import type { MovementCreateCommand } from "@/features/movements/command";
import type { MovementFeatureClient } from "@/features/movements/transport";
import type { OutboxRepository } from "@/lib/offline/outbox";
import { shouldQueueOffline } from "@/lib/offline/submit";

export function createNativeMovementTransport({
  client,
  outbox,
  ownerUserId,
  isCapacitor,
  isOnline,
}: {
  client: MovementFeatureClient;
  outbox: OutboxRepository;
  ownerUserId: string;
  isCapacitor: () => boolean;
  isOnline: () => boolean;
}): MovementCommandTransport {
  const owner = ownerUserId.trim();
  if (!owner) throw new Error("A signed-in user is required for movement commands.");

  return {
    create: async (command: MovementCreateCommand) => {
      const mobileCommand = { ...command, origin: "mobile" as const };
      try {
        await client.create(mobileCommand);
        return "saved";
      } catch (error) {
        const message = error instanceof Error ? error.message : "No se pudo registrar el movimiento.";
        if (!shouldQueueOffline({
          isCapacitor: isCapacitor(),
          online: isOnline(),
          message,
        })) throw error;

        await outbox.enqueue({
          clientMutationId: mobileCommand.clientMutationId,
          payload: mobileCommand,
          createdAt: new Date().toISOString(),
        }, owner);
        return "queued";
      }
    },
    previewRules: (command) => client.previewRules({ ...command, origin: "mobile" }),
  };
}
