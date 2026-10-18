import { beforeEach, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { getDashboardPreferences, saveDashboardPreferences } from "./dashboard";
import { preset } from "@/features/dashboard/preferences";
beforeEach(resetDb);
it("persists only validated user preferences and rejects hidden critical alerts or duplicate order", async () => {
  const a = await db.user.create({
    data: { email: "dashboard-a@example.test", passwordHash: "synthetic" },
  });
  const b = await db.user.create({
    data: { email: "dashboard-b@example.test", passwordHash: "synthetic" },
  });
  expect(await getDashboardPreferences(db, a.id)).toEqual(preset("budget"));
  await saveDashboardPreferences(db, a.id, preset("patrimonio"));
  expect(await getDashboardPreferences(db, a.id)).toEqual(preset("patrimonio"));
  expect(await getDashboardPreferences(db, b.id)).toEqual(preset("budget"));
  await expect(
    saveDashboardPreferences(db, a.id, {
      ...preset("simple"),
      hidden: ["reconciliation"],
    }),
  ).rejects.toThrow();
  await expect(
    saveDashboardPreferences(db, a.id, {
      ...preset("simple"),
      order: Array(8).fill("money"),
    }),
  ).rejects.toThrow();
  expect(await getDashboardPreferences(db, a.id)).toEqual(preset("patrimonio"));
});
