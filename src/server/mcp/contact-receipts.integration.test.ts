import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { contactWorkspace } from "@/server/features/contact-settlements";
import { createCreditCard } from "@/server/services/credit-cards";
import { createMovement } from "@/server/services/movements";
import { getOverview } from "@/server/services/overview";
import { resetDb } from "@/test/reset-db";
import { handleToolCall } from "./tools";

beforeEach(resetDb);

describe("MCP receipt persistence in PostgreSQL", () => {
  it("credits the receiving account once, nets reciprocal debt, and preserves gross card debt", async () => {
    const user = await db.user.create({
      data: { email: `${randomUUID()}@test.invalid`, passwordHash: "synthetic" },
    });
    const bank = await db.account.create({
      data: { userId: user.id, name: "Test bank", currency: "ARS", type: "bank" },
    });
    const contact = await db.contact.create({
      data: { userId: user.id, name: "Test payer", normalizedName: "test payer" },
    });
    const bucket = await db.bucket.create({
      data: { userId: user.id, name: "Shared shopping", currency: "ARS" },
    });
    const card = await createCreditCard(db, user.id, { name: "Test card", currency: "ARS" });
    await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: "500" });
    await createMovement(db, user.id, {
      type: "credit_expense", accountToId: card.account.id, amountTo: "160",
      bucketId: bucket.id, bucketAmount: "80", sharedWith: contact.name,
    });
    await createMovement(db, user.id, {
      type: "contact_expense", contactId: contact.id, bucketId: bucket.id, amount: "40", bucketAmount: "20",
    });
    const read = ["buckets:read"];
    const write = ["buckets:read", "buckets:write"];
    const requestedReceipt = {
      contactId: contact.id, accountId: bank.id, currency: "ARS",
      amount: "45", reason: "Synthetic bank transfer already received", clientMutationId: randomUUID(),
    };
    const before = await getOverview(db, user.id);
    const preview = await handleToolCall(db, user.id, "preview_contact_receipt", requestedReceipt, read);
    expect(preview).toMatchObject({
      netBefore: "60", reciprocalOffset: "20", netAfter: "15", linkedCardRecoveryAmount: "45",
    });
    const confirmation = { receipt: preview.receipt, previewToken: preview.previewToken };
    expect(await db.contactSettlement.count({ where: { userId: user.id } })).toBe(0);
    await expect(handleToolCall(db, user.id, "confirm_contact_receipt", confirmation, read))
      .rejects.toThrow("buckets:write");
    expect(await db.contactSettlement.count({ where: { userId: user.id } })).toBe(0);

    const [receipt, overlapping] = await Promise.all([
      handleToolCall(db, user.id, "confirm_contact_receipt", confirmation, write),
      handleToolCall(db, user.id, "confirm_contact_receipt", confirmation, write),
    ]);
    expect(overlapping).toEqual(receipt);
    expect(receipt).toMatchObject({ accountId: bank.id, amount: "45", currency: "ARS", reciprocalOffset: "20" });
    expect(await handleToolCall(db, user.id, "confirm_contact_receipt", confirmation, write)).toEqual(receipt);
    expect(await db.contactSettlement.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.movement.count({ where: { userId: user.id, source: "contact_settlement", type: "income" } }))
      .toBe(0);
    const after = await getOverview(db, user.id);
    const balance = (overview: typeof after, id: string) => new Decimal(overview.accounts.find((row) => row.id === id)!.balance);
    expect(balance(after, bank.id).minus(balance(before, bank.id)).toFixed()).toBe("45");
    expect(balance(after, card.account.id).toFixed()).toBe(balance(before, card.account.id).toFixed());
    expect((await contactWorkspace(db, user.id, contact.id)).contacts[0].balances[0])
      .toMatchObject({ net: "15" });
  });
});
