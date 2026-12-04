import { expect, it } from "vitest";

import { db } from "@/server/db";
import { handleToolCall } from "@/server/mcp/tools";
import { resetDb } from "@/test/reset-db";
import { getBudgetCloseDraft, saveBudgetCloseDraft } from "./budget-close-draft";
import { getBudgetClosePreview } from "../mcp/budget-close-preview";
import { localBudgetMonths } from "./budget-close-preview";

const timezone = "America/Argentina/Buenos_Aires";
const asOf = new Date("2026-12-01T02:59:59.999Z");

async function fixture() {
  await resetDb();
  const [owner, other] = await Promise.all(["owner", "other"].map((name) => db.user.create({
    data: { email: `${name}@example.test`, passwordHash: "test-only", timezone, fxRateUsdArs: "1700" },
  })));
  const [cash, reserve, grocery] = await Promise.all([
    db.account.create({ data: { userId: owner.id, name: "USD wallet", type: "wallet", currency: "USD" } }),
    db.bucket.create({ data: { userId: owner.id, name: "Protected savings", currency: "USD" } }),
    db.bucket.create({ data: { userId: owner.id, name: "Groceries", currency: "ARS" } }),
  ]);
  const input = {
    protectedAccountIds: [cash.id], protectedBuckets: [{ bucketId: reserve.id, backingAccountId: cash.id }],
    plan: { month: "2026-11", currency: "ARS" as const, envelopes: [{ bucketId: grocery.id, remaining: "2500.155" }] },
  };
  return { owner, other, cash, grocery, input };
}

it("persists only an owner-scoped draft, rejects stale revisions and respects the local month boundary", async () => {
  const { owner, other, input } = await fixture();
  expect(await getBudgetCloseDraft(db, owner.id, asOf)).toMatchObject({ month: "2026-11", draft: null });
  await expect(saveBudgetCloseDraft(db, other.id, { ...input, expectedRevision: null }, asOf)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const first = await saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: null }, asOf);
  expect(first).toMatchObject({ revision: 1, month: "2026-11" });
  expect(await getBudgetCloseDraft(db, other.id, asOf)).toMatchObject({ draft: null });
  expect(await getBudgetCloseDraft(db, owner.id, asOf)).toMatchObject({ draft: { revision: 1, issue: null, input } });
  await expect(saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: null }, asOf)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: 1 }, asOf)).toMatchObject({ revision: 2 });
  await expect(saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: 1 }, asOf)).rejects.toMatchObject({ code: "CONFLICT" });
  const nextMonth = new Date("2026-12-01T03:00:00.000Z");
  expect(await getBudgetCloseDraft(db, owner.id, nextMonth)).toMatchObject({ month: "2026-12", draft: null });
  await expect(saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: 2 }, nextMonth)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await db.movement.count({ where: { userId: owner.id } })).toBe(0);
  expect(await db.bucketPeriod.count({ where: { bucket: { userId: owner.id } } })).toBe(0);
});

it("does not silently drop archived protections or reinterpret a plan in another currency", async () => {
  const { owner, cash, input } = await fixture();
  await saveBudgetCloseDraft(db, owner.id, { ...input, expectedRevision: null }, asOf);
  await db.user.update({ where: { id: owner.id }, data: { defaultCurrency: "USD" } });
  expect(await getBudgetCloseDraft(db, owner.id, asOf)).toMatchObject({ draft: { issue: "Cambió la moneda del presupuesto.", input: null } });
  await db.user.update({ where: { id: owner.id }, data: { defaultCurrency: "ARS" } });
  await db.account.update({ where: { id: cash.id }, data: { archivedAt: asOf } });
  expect(await getBudgetCloseDraft(db, owner.id, asOf)).toMatchObject({ draft: { issue: expect.any(String), input: null } });
});

it("round trips via MCP and applies a saved draft only if explicitly supplied to the preview", async () => {
  const { owner, grocery, input } = await fixture();
  const plan = { ...input.plan, month: localBudgetMonths(new Date(), timezone).currentMonth };
  await handleToolCall(db, owner.id, "save_budget_close_draft", { ...input, plan, expectedRevision: null }, ["buckets:write"]);
  const saved = await handleToolCall(db, owner.id, "get_budget_close_draft", {}, ["buckets:read"]);
  expect(saved.draft).toMatchObject({ revision: 1, input: { ...input, plan } });
  const ordinary = await getBudgetClosePreview(db, owner.id, { ...input, plan: undefined });
  expect(ordinary.planSource).toBe("legacy_proposal_not_a_monthly_snapshot");
  const fromDraft = await handleToolCall(db, owner.id, "preview_budget_close", {
    ...saved.draft.input, scenarioRateArsPerUsd: "1400",
  }, ["buckets:read"]);
  expect(fromDraft).toMatchObject({
    mode: "read_only", planSource: "fixed_single_currency",
    close: { envelopes: [expect.objectContaining({ bucketId: grocery.id, remainingBefore: "2500.155" })] },
  });
  expect((await handleToolCall(db, owner.id, "get_budget_close_draft", {}, ["buckets:read"])).draft.revision).toBe(1);
});
