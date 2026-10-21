import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { materializeDueRules } from "@/server/services/recurrent-rules";
import { createMovement } from "@/server/services/movements";
import { featureHandlers } from "./registry";

let userId: string;
let otherUserId: string;
let accountId: string;
let bucketId: string;

beforeEach(async () => {
  await resetDb();
  const [user, other] = await Promise.all([
    db.user.create({ data: { email: "recurring-feature@example.test", passwordHash: "x" } }),
    db.user.create({ data: { email: "other-recurring-feature@example.test", passwordHash: "x" } }),
  ]);
  userId = user.id;
  otherUserId = other.id;
  accountId = (await db.account.create({ data: { userId, name: "Banco", type: "bank", currency: "ARS" } })).id;
  bucketId = (await db.bucket.create({ data: { userId, name: "Comida", currency: "ARS" } })).id;
});

const monthlyRule = () => ({
  name: "Alquiler",
  amountExpected: "100.125",
  currency: "ARS" as const,
  accountId,
  bucketId,
  frequency: "monthly" as const,
  dayOfMonth: 1,
});

describe("recurring and recovery feature handlers", () => {
  it("exposes owner-scoped recurring CRUD and validates the rule links", async () => {
    const handlers = featureHandlers(db, userId);
    const created = await handlers.recurrentRuleCreate(monthlyRule());

    expect(created.userId).toBe(userId);
    expect(created.amountExpected.toString()).toBe("100.125");
    expect(await handlers.recurrentRuleList({})).toEqual([created]);
    expect(await featureHandlers(db, otherUserId).recurrentRuleList({})).toEqual([]);
    await expect(
      handlers.recurrentRuleCreate({ ...monthlyRule(), frequency: "weekly", dayOfWeek: 1, dayOfMonth: 1 }),
    ).rejects.toThrow();
    await expect(
      handlers.recurrentRuleCreate({ ...monthlyRule(), accountId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toThrow("Cuenta no encontrada");

    const updated = await handlers.recurrentRuleUpdate({ ...monthlyRule(), id: created.id, active: false });
    expect(updated.active).toBe(false);
    expect((await handlers.recurrentRuleArchive({ id: created.id })).id).toBe(created.id);
    expect((await handlers.recurrentRuleList({}))[0]?.active).toBe(false);
  });

  it("keeps reminder confirmation and skipping canonical, pending-only, and owner-scoped", async () => {
    const handlers = featureHandlers(db, userId);
    const rule = await handlers.recurrentRuleCreate(monthlyRule());
    await db.recurrentRule.update({ where: { id: rule.id }, data: { nextRunAt: new Date("2026-07-01T12:00:00Z") } });
    await materializeDueRules(db, new Date("2026-07-02T12:00:00Z"));
    const [reminder] = await handlers.recurrentRuleListReminders({ status: "pending" });
    expect(reminder).toBeDefined();
    if (!reminder) return;

    const foreign = featureHandlers(db, otherUserId);
    expect(await foreign.recurrentRuleListReminders({})).toEqual([]);
    await expect(foreign.recurrentRuleSkipReminder({ id: reminder.id })).rejects.toMatchObject({ code: "CONFLICT" });
    const movement = await handlers.recurrentRuleConfirmReminder({ id: reminder.id, amount: "120.25" });
    expect(movement).toMatchObject({ source: "recurrent", reminderId: reminder.id, userId });
    expect((await db.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("confirmed");
    await expect(handlers.recurrentRuleConfirmReminder({ id: reminder.id })).rejects.toMatchObject({ code: "CONFLICT" });

    const second = await db.reminder.create({
      data: {
        userId,
        recurrentRuleId: rule.id,
        scheduledFor: new Date("2026-07-03T12:00:00Z"),
        accountId,
        bucketId,
        amountExpected: "10",
        currency: "ARS",
        description: "Otro gasto",
      },
    });
    expect((await handlers.recurrentRuleSkipReminder({ id: second.id })).id).toBe(second.id);
    expect(await db.movement.count({ where: { reminderId: second.id } })).toBe(0);
    expect((await db.reminder.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("skipped");
  });

  it("settles a recovery through the canonical idempotent service and scopes listings", async () => {
    const original = await createMovement(db, userId, {
      type: "expense",
      accountFromId: accountId,
      amountFrom: "300",
      bucketId,
      bucketAmount: "100",
      sharedWith: "Ana",
    });
    const recovery = (await featureHandlers(db, userId).recoveryList({ status: "open" }))[0];
    expect(recovery).toBeDefined();
    expect(recovery?.movementId).toBe(original.id);
    expect(recovery?.movement.sharedWith).toBe("Ana");
    expect(await featureHandlers(db, otherUserId).recoveryList({ status: "open" })).toEqual([]);
    if (!recovery) return;

    const destinationId = (await db.account.create({ data: { userId, name: "Efectivo", type: "cash", currency: "ARS" } })).id;
    const input = {
      recoveryId: recovery.id,
      amount: "50.1250",
      accountToId: destinationId,
      description: "Cobro parcial",
      clientMutationId: randomUUID(),
    };
    const handlers = featureHandlers(db, userId);
    const settled = await handlers.recoverySettle(input);
    expect(settled).toMatchObject({ remaining: "149.875", settledAmount: "50.125", allocationReason: "cash_expense" });
    expect(await handlers.recoverySettle(input)).toEqual(settled);
    expect(await db.movement.count({ where: { userId, clientMutationId: input.clientMutationId } })).toBe(1);
    expect((await handlers.recoveryList({ status: "open" }))[0]?.amount.toString()).toBe("149.875");

    expect(() => handlers.recoverySettle({ ...input, clientMutationId: randomUUID(), amount: "0.00001" })).toThrow();
    const foreignAccount = (await db.account.create({ data: { userId: otherUserId, name: "Privada", type: "bank", currency: "ARS" } })).id;
    await expect(
      handlers.recoverySettle({ ...input, clientMutationId: randomUUID(), accountToId: foreignAccount }),
    ).rejects.toThrow("Cuenta de ingreso no encontrada");
  });
});
