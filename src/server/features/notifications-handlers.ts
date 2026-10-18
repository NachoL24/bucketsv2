import type { PrismaClient } from "@prisma/client";
import { getOverview } from "@/server/services/overview";
import { createMovement } from "@/server/services/movements";
import { createInput } from "@/server/trpc/routers/movement";
export function notificationHandlers(db: PrismaClient, userId: string) {
  return {
    notificationContext: () => getOverview(db, userId),
    notificationConfirm: async (raw: unknown) => {
      const input = createInput.parse(raw);
      const movement = await createMovement(
        db,
        userId,
        { ...input, origin: "notification" },
        { source: "notification" },
      );
      return { id: movement.id };
    },
  };
}
