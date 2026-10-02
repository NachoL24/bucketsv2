import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { accountBalanceFor, bucketAvailableFor } from "@/server/services/bucket-queries";
import { materializeDueRules } from "@/server/services/recurrent-rules";
import { resetDb } from "@/test/reset-db";
import { appRouter } from "../router";
import { createTRPCContext } from "../context";

async function caller(userId: string) {
  return appRouter.createCaller(await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } }));
}

let userId: string; let accountId: string; let bucketId: string;
beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "a@a.com", passwordHash: "x" } })).id;
  accountId = (await db.account.create({ data: { userId, name: "cash", type: "cash", currency: "ARS" } })).id;
  bucketId = (await db.bucket.create({ data: { userId, name: "food", currency: "ARS" } })).id;
});

const rule = () => ({ name: "Alquiler", frequency: "monthly" as const, dayOfMonth: 1, amountExpected: "100", currency: "ARS" as const, accountId, bucketId });

describe("recurrent rules", () => {
  it("validates owned, active same-currency links", async () => {
    const api = await caller(userId);
    const usd = await db.bucket.create({ data: { userId, name: "usd", currency: "USD" } });
    await expect(api.recurrentRule.create({ ...rule(), bucketId: usd.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const other = await db.user.create({ data: { email: "b@b.com", passwordHash: "x" } });
    const theirs = await db.account.create({ data: { userId: other.id, name: "theirs", type: "cash", currency: "ARS" } });
    await expect(api.recurrentRule.create({ ...rule(), accountId: theirs.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("materializes once across concurrent ticks and confirms exactly once", async () => {
    const api = await caller(userId);
    await db.bucketPeriod.create({ data: { bucketId, periodStart: new Date("2026-07-01"), allocated: "100", sourceCurrency: "ARS" } });
    const recurrent = await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date("2026-07-01T12:00:00Z") } });
    const now = new Date("2026-07-02T12:00:00Z");
    await Promise.all([materializeDueRules(db, now), materializeDueRules(db, now)]);
    const reminders = await db.reminder.findMany({ where: { recurrentRuleId: recurrent.id } });
    expect(reminders).toHaveLength(1);
    const id = reminders[0]!.id;
    const results = await Promise.allSettled([
      api.recurrentRule.confirmReminder({ id, amount: "125.50" }),
      api.recurrentRule.confirmReminder({ id, amount: "125.50" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const movement = await db.movement.findUniqueOrThrow({ where: { reminderId: id } });
    expect(movement.source).toBe("recurrent");
    expect(movement.description).toBe("Alquiler");
    expect(movement.occurredAt.toISOString()).toBe("2026-07-01T15:00:00.000Z");
    expect((await db.reminder.findUniqueOrThrow({ where: { id } })).status).toBe("confirmed");
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("-125.5");
    expect((await bucketAvailableFor(db, bucketId)).toString()).toBe("-25.5");
    expect((await db.reminder.findUniqueOrThrow({ where: { id } })).amountExpected.toString()).toBe("100");
    expect((await db.recurrentRule.findUniqueOrThrow({ where: { id: recurrent.id } })).amountExpected.toString()).toBe("100");
  });

  it("rejects an invalid actual amount", async () => {
    const reminder = await db.reminder.create({ data: { userId, recurrentRuleId: (await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date() } })).id, scheduledFor: new Date("2026-07-01"), accountId, bucketId, amountExpected: "100", currency: "ARS", description: "Alquiler" } });
    await expect((await caller(userId)).recurrentRule.confirmReminder({ id: reminder.id, amount: "0" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("skips a pending reminder without movement", async () => {
    const reminder = await db.reminder.create({ data: { userId, recurrentRuleId: (await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date() } })).id, scheduledFor: new Date("2026-07-01"), accountId, bucketId, amountExpected: "100", currency: "ARS", description: "Alquiler" } });
    await (await caller(userId)).recurrentRule.skipReminder({ id: reminder.id });
    expect((await db.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("skipped");
    expect(await db.movement.count()).toBe(0);
  });
});

describe("recurrent rule snapshots", () => {
  it("does not let another user list or respond to a reminder", async () => {
    const reminder = await db.reminder.create({ data: { userId, recurrentRuleId: (await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date() } })).id, scheduledFor: new Date("2026-07-01"), accountId, bucketId, amountExpected: "100", currency: "ARS", description: "Alquiler" } });
    const other = await db.user.create({ data: { email: "other@a.com", passwordHash: "x" } });
    const api = await caller(other.id);
    expect(await api.recurrentRule.list()).toEqual([]);
    expect(await api.recurrentRule.listReminders({})).toEqual([]);
    await expect(api.recurrentRule.skipReminder({ id: reminder.id })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await db.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("pending");
  });

  it("keeps the materialized name and amount after rule edits", async () => {
    const recurrent = await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date("2026-07-01T12:00:00Z") } });
    await materializeDueRules(db, new Date("2026-07-02T00:00:00Z"));
    const reminder = await db.reminder.findFirstOrThrow({ where: { recurrentRuleId: recurrent.id } });
    await (await caller(userId)).recurrentRule.update({ ...rule(), id: recurrent.id, name: "Alquiler nuevo", amountExpected: "200" });
    const unchanged = await db.reminder.findUniqueOrThrow({ where: { id: reminder.id } });
    expect(unchanged.description).toBe("Alquiler");
    expect(unchanged.amountExpected.toString()).toBe("100");
    expect(unchanged.currency).toBe("ARS");
  });

  it("rolls back a failed confirmation to pending", async () => {
    const recurrent = await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date() } });
    const reminder = await db.reminder.create({ data: { userId, recurrentRuleId: recurrent.id, scheduledFor: new Date("2026-07-01"), accountId, bucketId, amountExpected: "100", currency: "ARS", description: "Alquiler" } });
    await db.account.update({ where: { id: accountId }, data: { archivedAt: new Date() } });
    await expect((await caller(userId)).recurrentRule.confirmReminder({ id: reminder.id })).rejects.toThrow();
    expect((await db.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("pending");
  });

  it("uses the owner timezone and catches up weekly occurrences", async () => {
    await db.user.update({ where: { id: userId }, data: { timezone: "America/Argentina/Buenos_Aires" } });
    const recurrent = await db.recurrentRule.create({ data: { ...rule(), frequency: "weekly", dayOfWeek: 1, dayOfMonth: null, userId, nextRunAt: new Date("2026-06-29T12:00:00Z") } });
    await materializeDueRules(db, new Date("2026-07-13T12:00:00Z"));
    const reminders = await db.reminder.findMany({ where: { recurrentRuleId: recurrent.id }, orderBy: { scheduledFor: "asc" } });
    expect(reminders.map((r) => r.scheduledFor.toISOString().slice(0, 10))).toEqual(["2026-06-29", "2026-07-06", "2026-07-13"]);
  });
});
