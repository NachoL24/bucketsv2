import { beforeEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { notificationHandlers } from "./notifications-handlers";
import { saveRule, previewRules } from "./rules";
beforeEach(resetDb);
it("uses the authenticated notification source, requires rule review and confirms once across retries", async () => {
  const user = await db.user.create({
    data: { email: "native-rules@example.test", passwordHash: "synthetic" },
  });
  const account = await db.account.create({
    data: {
      userId: user.id,
      name: "Synthetic cash",
      type: "cash",
      currency: "ARS",
    },
  });
  const bucket = await db.bucket.create({
    data: { userId: user.id, name: "Synthetic food", currency: "ARS" },
  });
  const other = await db.user.create({
    data: { email: "foreign-native@example.test", passwordHash: "synthetic" },
  });
  const handlers = notificationHandlers(db, user.id);
  await saveRule(db, user.id, {
    name: "Notification review",
    priority: 1,
    mode: "propose",
    conditions: { merchantContains: "super", source: "notification" },
    actions: { bucketId: bucket.id },
  });
  const payload = {
    type: "expense" as const,
    accountFromId: account.id,
    amountFrom: "10",
    description: "SUPER",
    clientMutationId: randomUUID(),
  };
  await expect(handlers.notificationConfirm(payload)).rejects.toMatchObject({
    code: "PRECONDITION_FAILED",
  });
  expect(await db.movement.count()).toBe(0);
  const preview = await previewRules(db, user.id, payload, "notification");
  const accepted = {
    ...payload,
    confirmedRuleId: preview.chosen!.id,
    confirmedRuleVersion: preview.chosen!.version,
  };
  const results = await Promise.all([
    handlers.notificationConfirm(accepted),
    handlers.notificationConfirm(accepted),
  ]);
  expect(results[0].id).toBe(results[1].id);
  expect(
    (await db.movement.findUniqueOrThrow({ where: results[0] })).source,
  ).toBe("notification");
  expect(await db.movementRuleAudit.count()).toBe(1);
  expect(
    (await notificationHandlers(db, other.id).notificationContext()).accounts,
  ).toEqual([]);
  await expect(
    notificationHandlers(db, other.id).notificationConfirm(payload),
  ).rejects.toThrow();
});
