import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { db } from "@/server/db";
import { handleToolCall } from "@/server/mcp/tools";
import { accountBalanceFor } from "./bucket-queries";
import { deleteMovement } from "./movement-delete";

it("records one envelope-only adjustment through MCP and preserves cash, contacts and spendable funds", async () => {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "synthetic", timezone: "UTC", fxRateUsdArs: "1700" } });
  const userId = user.id;
  const account = await db.account.create({ data: { userId, name: "Test bank", type: "bank", currency: "ARS" } });
  const bucket = await db.bucket.create({ data: { userId, name: "Housing", currency: "ARS" } });
  const contact = await db.contact.create({ data: { userId, name: "Roommate", normalizedName: "roommate" } });
  const occurredAt = new Date();
  await db.movement.create({ data: { userId, type: "income", occurredAt, accountToId: account.id, amountTo: "20000", currencyTo: "ARS" } });
  const bill = await db.movement.create({ data: { userId, type: "expense", occurredAt, bucketId: bucket.id,
    accountFromId: account.id, amountFrom: "10000", currencyFrom: "ARS", bucketDelta: "-10000" } });
  const receipt = await db.movement.create({ data: { userId, type: "income", occurredAt,
    source: "contact_settlement", accountToId: account.id, amountTo: "4400", currencyTo: "ARS" } });
  const settlement = await db.contactSettlement.create({ data: { userId, contactId: contact.id, accountId: account.id, currency: "ARS", amount: "4400",
    direction: "receive", clientMutationId: randomUUID(), request: {}, detail: { movementIds: [receipt.id], recoveries: [], funding: [] } } });
  await db.contactLedgerEntry.create({ data: { userId, contactId: contact.id, currency: "ARS", amount: "-4400", kind: "receipt", sourceMovementId: receipt.id, settlementId: settlement.id } });

  const args = { bucketId: bucket.id, expenseIds: [bill.id], receiptId: receipt.id, priorPeriodReceipt: "300",
    creditOpening: "1600.55", creditClosing: "2300.8", label: "Shared housing and agency credit" };
  const read = () => handleToolCall(db, userId, "get_spendable_budget", { protectedAccountIds: [], protectedBuckets: [] });
  const baseline = await read();
  const withReadScope = ["buckets:read"];
  const plan = await handleToolCall(db, userId, "preview_noncash_reconciliation", args, withReadScope);
  expect(plan.snapshot.amounts.personalCost).toBe("5199.75");
  expect(plan.movementId).toBeNull();
  const payload = { reconciliation: args, previewToken: plan.previewToken };
  await expect(handleToolCall(db, userId, "confirm_noncash_reconciliation", payload, withReadScope)).rejects.toThrow();
  await expect(handleToolCall(db, userId, "confirm_noncash_reconciliation", { ...payload, previewToken: "0".repeat(64) })).rejects.toThrow(/previa/);
  expect(await db.movement.count({ where: { userId } })).toBe(3);
  const applied = await handleToolCall(db, userId, "confirm_noncash_reconciliation", payload);
  const retry = await handleToolCall(db, userId, "confirm_noncash_reconciliation", payload);
  expect(retry.movementId).toBe(applied.movementId);
  expect(await db.movement.count({ where: { userId } })).toBe(4);
  const detail = await handleToolCall(db, userId, "get_bucket_detail", { id: bucket.id });
  expect(detail).toMatchObject({ available: "-5199.75", history: [{ allocated: "0", spent: "5199.75" }] });
  expect(detail.noncashReconciliations[0].amounts.creditClosing).toBe("2300.8");
  expect((await accountBalanceFor(db, account.id, userId)).toFixed()).toBe("14400");
  expect(await read()).toMatchObject({ toAssignArs: baseline.toAssignArs, totalSpendableArs: baseline.totalSpendableArs,
    contactBudgetPositions: baseline.contactBudgetPositions });
  await expect(deleteMovement(db, userId, bill.id)).rejects.toThrow(/conciliación/);
  await deleteMovement(db, userId, applied.movementId);
  expect(await handleToolCall(db, userId, "get_bucket_detail", { id: bucket.id })).toMatchObject({ available: "-10000" });
});
