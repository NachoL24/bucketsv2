import { createInput } from "@/server/trpc/routers/movement";
import { createMovement } from "@/server/services/movements";
import type { PrismaClient } from "@prisma/client";

export function movementHandlers(db: PrismaClient, userId: string) {
  return {
    movementCreate: async (input: unknown) => {
      const command = createInput.parse(input);
      return createMovement(db, userId, command, {
        source: command.origin ?? "web",
      });
    },
  };
}
