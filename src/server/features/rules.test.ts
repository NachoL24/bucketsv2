import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import {
  accountBalanceFor,
  bucketAvailableFor,
} from "@/server/services/bucket-queries";
import { saveRule, previewRules, correctClassification } from "./rules";
let userId: string, accountId: string, bucketId: string, contactId: string;
beforeEach(async () => {
  await resetDb();
  userId = (
    await db.user.create({
      data: { email: "synthetic-rules@example.test", passwordHash: "x" },
    })
  ).id;
  accountId = (
    await db.account.create({
      data: { userId, name: "Synthetic bank", currency: "ARS", type: "bank" },
    })
  ).id;
  bucketId = (
    await db.bucket.create({ data: { userId, name: "Super", currency: "ARS" } })
  ).id;
  contactId = (
    await db.contact.create({
      data: {
        userId,
        name: "Synthetic Cami",
        normalizedName: "synthetic cami",
      },
    })
  ).id;
  await createMovement(db, userId, {
    type: "income",
    accountToId: accountId,
    amountTo: "1000",
  });
});
const expense = () => ({
  type: "expense" as const,
  accountFromId: accountId,
  amountFrom: "100",
  description: "COMPRA DÍA synthetic",
});
const rule = () => ({
  name: "Super 60/40",
  priority: 100,
  mode: "auto" as const,
  conditions: { merchantContains: "dia" },
  actions: { bucketId, ownPercent: 60, contactId },
});
describe("auditable merchant rules", () => {
  it("normalizes merchants and preserves total, own share and recovery without duplicate creation", async () => {
    await saveRule(db, userId, rule());
    const command = { ...expense(), clientMutationId: randomUUID() };
    const rows = await Promise.all([
      createMovement(db, userId, command),
      createMovement(db, userId, command),
    ]);
    expect(rows[0].id).toBe(rows[1].id);
    expect(rows[0].aRecuperar?.toString()).toBe("40");
    expect(rows[0].bucketDelta?.toString()).toBe("-60");
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("900");
    expect((await db.recovery.findFirstOrThrow()).amount.toString()).toBe("40");
    expect(await db.movementRuleAudit.count()).toBe(1);
  });
  it("chooses deterministic priority, previews without writes and requires explicit review", async () => {
    await saveRule(db, userId, rule());
    const chosen = await saveRule(db, userId, {
      ...rule(),
      name: "Review first",
      mode: "propose",
      priority: 1,
    });
    const preview = await previewRules(db, userId, expense());
    expect(preview.chosen?.id).toBe(chosen.id);
    expect(preview.collisions).toHaveLength(1);
    expect(await db.movement.count()).toBe(1);
    await expect(createMovement(db, userId, expense())).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(await db.movement.count()).toBe(1);
    const accepted = await createMovement(db, userId, {
      ...expense(),
      confirmedRuleId: chosen.id,
      confirmedRuleVersion: preview.chosen!.version,
    });
    expect(accepted.aRecuperar?.toString()).toBe("40");
  });
  it("honors source constraints and explicit bypass, including ignore mode", async () => {
    await saveRule(db, userId, {
      ...rule(),
      mode: "ignore",
      conditions: { merchantContains: "dia", source: "mcp" },
    });
    expect(
      (await previewRules(db, userId, expense(), "web")).chosen,
    ).toBeNull();
    await expect(
      createMovement(db, userId, expense(), { source: "mcp" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const kept = await createMovement(
      db,
      userId,
      { ...expense(), ruleMode: "bypass" },
      { source: "mcp" },
    );
    expect(kept.bucketId).toBeNull();
    expect(kept.source).toBe("mcp");
  });
  it("corrects category/shared split atomically while preserving cash and audit history", async () => {
    await saveRule(db, userId, rule());
    const original = await createMovement(db, userId, expense());
    const next = await db.bucket.create({
      data: { userId, name: "Corrected category", currency: "ARS" },
    });
    await correctClassification(db, userId, {
      movementId: original.id,
      bucketId: next.id,
      ownAmount: "75",
      contactId,
      reason: "Synthetic corrected share",
    });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("900");
    expect((await bucketAvailableFor(db, bucketId)).toString()).toBe("0");
    expect((await bucketAvailableFor(db, next.id)).toString()).toBe("-75");
    expect((await db.recovery.findFirstOrThrow()).amount.toString()).toBe("25");
    expect(
      (
        await db.contactLedgerEntry.aggregate({ _sum: { amount: true } })
      )._sum.amount?.toString(),
    ).toBe("25");
    expect(await db.movementRuleAudit.count()).toBe(2);
  });
  it("rejects foreign actions and invalid split rules", async () => {
    const other = (
      await db.user.create({
        data: { email: "other-rules@example.test", passwordHash: "x" },
      })
    ).id;
    await expect(saveRule(db, other, rule())).rejects.toThrow();
    await expect(
      saveRule(db, userId, { ...rule(), actions: { ownPercent: 60 } }),
    ).rejects.toThrow("contacto");
  });
});
