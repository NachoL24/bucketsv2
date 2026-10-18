import { getDashboardPreferences, saveDashboardPreferences } from "./dashboard";
import type { PrismaClient } from "@prisma/client";
export function dashboardHandlers(db: PrismaClient, userId: string) {
  return {
    dashboardGet: () => getDashboardPreferences(db, userId),
    dashboardSave: (input: unknown) =>
      saveDashboardPreferences(db, userId, input),
  };
}
