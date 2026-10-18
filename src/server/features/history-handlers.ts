import type { PrismaClient } from "@prisma/client";
import { exportMovements, searchMovements } from "./history";
import { historyFilters } from "@/features/movements/filters";
export function historyHandlers(db: PrismaClient, userId: string) {
  return {
    history: (input: unknown) =>
      searchMovements(db, userId, historyFilters.parse(input)),
    historyExport: (input: unknown) =>
      exportMovements(db, userId, historyFilters.parse(input)),
  };
}
