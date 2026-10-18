import type { PrismaClient } from "@prisma/client";
import {
  dashboardPreferences,
  parsePreferences,
} from "@/features/dashboard/preferences";
export async function getDashboardPreferences(
  db: PrismaClient,
  userId: string,
) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { dashboardPreferences: true },
  });
  return parsePreferences(user.dashboardPreferences);
}
export async function saveDashboardPreferences(
  db: PrismaClient,
  userId: string,
  raw: unknown,
) {
  const preferences = dashboardPreferences.parse(raw);
  await db.user.update({
    where: { id: userId },
    data: { dashboardPreferences: preferences },
  });
  return preferences;
}
