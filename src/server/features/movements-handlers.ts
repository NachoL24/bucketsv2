import { createInput } from "@/server/trpc/routers/movement";
import { createMovement } from "@/server/services/movements";
import { deleteMovement } from "@/server/services/movement-delete";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

const movementDeleteInput = z.object({ id: z.string().uuid() });

export function movementHandlers(db: PrismaClient, userId: string) {
  return {
    movementCreate: async (input: unknown) => {
      const command = createInput.parse(input);
      return createMovement(db, userId, command, {
        source: command.origin ?? "web",
      });
    },
    movementDelete: async (input: unknown) => {
      const { id } = movementDeleteInput.parse(input);
      return deleteMovement(db, userId, id);
    },
  };
}
