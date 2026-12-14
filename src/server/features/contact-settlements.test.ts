import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { handleToolCall } from "@/server/mcp/tools";
import { createCreditCard } from "@/server/services/credit-cards";
import { appendContactLedgerEntry } from "@/server/services/contacts";
import {
  accountBalanceFor,
  bucketAvailableFor,
} from "@/server/services/bucket-queries";
import {
  settleContact,
  reverseContactSettlement,
  contactWorkspace,
  migrateContactRecovery,
  reverseContactOpening,
} from "./contact-settlements";
let userId: string, accountId: string, bucketId: string, contactId: string;
beforeEach(async () => {
  await resetDb();
  userId = (
    await db.user.create({
      data: { email: "synthetic-contact@example.test", passwordHash: "x" },
    })
  ).id;
  accountId = (
    await db.account.create({
      data: { userId, name: "Synthetic bank", currency: "ARS", type: "bank" },
    })
  ).id;
  bucketId = (
    await db.bucket.create({
      data: { userId, name: "Shared", currency: "ARS" },
    })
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
const command = () => ({
  contactId,
  accountId,
  currency: "ARS" as const,
  direction: "receive" as const,
  amount: "5",
  reason: "Synthetic transfer",
  netMutual: true as const,
  clientMutationId: randomUUID(),
});
async function balance(currency = "ARS") {
  return (
    await contactWorkspace(db, userId, contactId)
  ).contacts[0].balances.find((b) => b.currency === currency)!;
}
describe("shared contact settlements", () => {
  it("nets mutual debts, receives partially and reverses with cash/recovery audit intact", async () => {
    const original = await createMovement(db, userId, {
      type: "expense",
      accountFromId: accountId,
      amountFrom: "100",
      bucketId,
      bucketAmount: "60",
      sharedWith: "Synthetic Cami",
    });
    await createMovement(db, userId, {
      type: "contact_expense",
      contactId,
      bucketId,
      amount: "100",
      bucketAmount: "25",
    });
    expect(await balance()).toMatchObject({
      credit: "40",
      debt: "25",
      net: "15",
    });
    const input = command();
    const result = await settleContact(db, userId, input);
    expect(await settleContact(db, userId, input)).toEqual(result);
    expect(await balance()).toMatchObject({
      credit: "10",
      debt: "0",
      net: "10",
    });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("905");
    await reverseContactSettlement(db, userId, {
      id: result.id,
      reason: "Synthetic refund",
      clientMutationId: randomUUID(),
    });
    expect(await balance()).toMatchObject({
      credit: "40",
      debt: "25",
      net: "15",
    });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("900");
    expect(
      (
        await db.recovery.aggregate({
          where: { status: "open" },
          _sum: { amount: true },
        })
      )._sum.amount?.toString(),
    ).toBe("40");
    expect(
      await db.movement.findUnique({ where: { id: original.id } }),
    ).not.toBeNull();
    await expect(
      reverseContactSettlement(db, userId, {
        id: result.id,
        reason: "Duplicate",
        clientMutationId: randomUUID(),
      }),
    ).rejects.toThrow();
  });
  it("pays a contact without another category charge, never nets ARS against USD", async () => {
    await createMovement(db, userId, {
      type: "contact_expense",
      contactId,
      bucketId,
      amount: "80",
      bucketAmount: "50",
    });
    await appendContactLedgerEntry(db, userId, {
      contactId,
      currency: "USD",
      amount: "10",
      description: "Synthetic USD opening",
    });
    const input = { ...command(), direction: "pay" as const, amount: "20" };
    const results = await Promise.all([
      settleContact(db, userId, input),
      settleContact(db, userId, input),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("980");
    expect((await bucketAvailableFor(db, bucketId)).toString()).toBe("-50");
    expect(await balance()).toMatchObject({ debt: "30", net: "-30" });
    expect(await balance("USD")).toMatchObject({ credit: "10", net: "10" });
    await expect(
      settleContact(db, userId, {
        ...input,
        clientMutationId: randomUUID(),
        amount: "31",
      }),
    ).rejects.toThrow();
    await expect(
      settleContact(db, userId, {
        ...input,
        clientMutationId: randomUUID(),
        accountId: undefined,
      }),
    ).rejects.toThrow();
  });
  it("migrates historical principal and receipts once without changing accounts", async () => {
    const movement = await db.movement.create({
      data: {
        userId,
        type: "expense",
        accountFromId: accountId,
        amountFrom: "50",
        currencyFrom: "ARS",
        occurredAt: new Date(),
        sharedWith: "Synthetic Cami",
        aRecuperar: "20",
      },
    });
    const receipt = await db.movement.create({
      data: {
        userId,
        type: "income",
        accountToId: accountId,
        amountTo: "5",
        currencyTo: "ARS",
        occurredAt: new Date(),
        source: "recovery",
      },
    });
    await db.recovery.createMany({
      data: [
        { userId, movementId: movement.id, amount: "15", currency: "ARS" },
        {
          userId,
          movementId: movement.id,
          amount: "5",
          currency: "ARS",
          status: "settled",
          settlementMovementId: receipt.id,
          settlementKind: "cash",
        },
      ],
    });
    const before = (await accountBalanceFor(db, accountId)).toString();
    expect(
      (
        await migrateContactRecovery(db, userId, {
          movementId: movement.id,
          contactId,
        })
      ).migrated,
    ).toBe(true);
    expect(
      (
        await migrateContactRecovery(db, userId, {
          movementId: movement.id,
          contactId,
        })
      ).migrated,
    ).toBe(false);
    expect(await balance()).toMatchObject({ credit: "15", net: "15" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe(before);
    expect(await db.contactMigration.count()).toBe(1);
  });
  it("releases only unused receipt funding when reversing a card recovery", async () => {
    const card = await createCreditCard(db, userId, {
      name: "Synthetic Visa",
      currency: "ARS",
    });
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: card.account.id,
      amountTo: "100",
      bucketId,
      bucketAmount: "60",
      sharedWith: "Synthetic Cami",
    });
    const result = await settleContact(db, userId, {
      ...command(),
      amount: "10",
    });
    expect(
      (await bucketAvailableFor(db, card.paymentBucket.id)).toString(),
    ).toBe("10");
    await reverseContactSettlement(db, userId, {
      id: result.id,
      reason: "Synthetic card receipt refund",
      clientMutationId: randomUUID(),
    });
    expect(
      (await bucketAvailableFor(db, card.paymentBucket.id)).toString(),
    ).toBe("0");
    expect((await accountBalanceFor(db, card.account.id)).toString()).toBe(
      "100",
    );
    expect(await balance()).toMatchObject({ credit: "40" });
  });
  it("compensates manual openings without destructive delete or foreign access", async () => {
    const entry = await appendContactLedgerEntry(db, userId, {
      contactId,
      currency: "ARS",
      amount: "50",
      description: "Synthetic opening",
    });
    const reversed = await reverseContactOpening(
      db,
      userId,
      entry.id,
      "Synthetic correction",
    );
    expect(await reverseContactOpening(db, userId, entry.id, "Retry")).toEqual(
      reversed,
    );
    expect(await balance()).toMatchObject({ credit: "0", debt: "0", net: "0" });
    const other = (
      await db.user.create({
        data: { email: "foreign-contact@example.test", passwordHash: "x" },
      })
    ).id;
    await expect(settleContact(db, other, command())).rejects.toThrow();
    await expect(
      db.contactLedgerEntry.delete({ where: { id: entry.id } }),
    ).rejects.toThrow();
  });
});

describe("outgoing contact payments through MCP", () => {
  it("records consecutive historical payments after offsetting the first", async () => {
    await db.user.update({ where: { id: userId }, data: { timezone: "America/Argentina/Buenos_Aires" } });
    await createMovement(db, userId, {
      type: "contact_expense", contactId, bucketId, amount: "100", bucketAmount: "100",
      occurredAt: "2025-05-14T12:00:00-03:00",
    });
    await createMovement(db, userId, {
      type: "expense", accountFromId: accountId, bucketId, amountFrom: "30", bucketAmount: "10",
      sharedWith: "Synthetic Cami", occurredAt: "2025-05-14T18:00:00-03:00",
    });
    const first = {
      contactId, accountId, currency: "ARS", amount: "30", netMutual: true,
      occurredAt: "2025-05-15", reason: "Example partial payment", clientMutationId: randomUUID(),
    };
    const pay = async (input: typeof first) => {
      const preview = await handleToolCall(db, userId, "preview_contact_payment", input);
      return handleToolCall(db, userId, "confirm_contact_payment", { payment: preview.payment, previewToken: preview.previewToken });
    };
    expect(await pay(first)).toMatchObject({ reciprocalOffset: "20" });
    const second = { ...first, netMutual: false, amount: "50", occurredAt: "2025-05-16", clientMutationId: randomUUID() };
    expect(await pay(second)).toMatchObject({ amount: "50", occurredAt: "2025-05-16T15:00:00.000Z" });
    expect(await balance()).toMatchObject({ debt: "0", credit: "0" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("890");
  });

  it("posts the actual local day, debits the net once, and clears a card recovery without charging the bucket", async () => {
    await db.user.update({ where: { id: userId }, data: { timezone: "America/Argentina/Buenos_Aires" } });
    await db.contact.update({ where: { id: contactId }, data: { name: "Example payee", normalizedName: "example payee" } });
    const card = await createCreditCard(db, userId, { name: "Example card", currency: "ARS" });
    const original = await createMovement(db, userId, {
      type: "credit_expense", accountToId: card.account.id, amountTo: "90",
      bucketId, bucketAmount: "50", sharedWith: "Example payee", occurredAt: "2025-05-14T21:00:00-03:00",
    });
    await createMovement(db, userId, { type: "contact_expense", contactId, bucketId, amount: "100", bucketAmount: "65", occurredAt: "2025-05-15T22:30:00-03:00" });
    const input = {
      contactId, accountId, currency: "ARS", amount: "25", netMutual: true,
      occurredAt: "2025-05-15", reason: "Example payment after agreed offset", clientMutationId: randomUUID(),
    };
    const before = (await bucketAvailableFor(db, bucketId)).toString();
    const preview = await handleToolCall(db, userId, "preview_contact_payment", input, ["buckets:read"]);
    expect(await db.contactSettlement.count()).toBe(0);
    expect(preview).toMatchObject({ payableBefore: "65", receivableBefore: "40", reciprocalOffset: "40",
      payableAfter: "0", receivableAfter: "0", occurredAt: "2025-05-15T15:00:00.000Z" });
    const request = { payment: preview.payment, previewToken: preview.previewToken };
    await expect(handleToolCall(db, userId, "confirm_contact_payment", request, ["buckets:read"])).rejects.toThrow();
    const result = await handleToolCall(db, userId, "confirm_contact_payment", request, ["buckets:write"]);
    expect(await handleToolCall(db, userId, "confirm_contact_payment", request, ["buckets:write"])).toEqual(result);
    expect(result).toMatchObject({ amount: "25", reciprocalOffset: "40", occurredAt: "2025-05-15T15:00:00.000Z" });
    expect(result.movementIds).toHaveLength(1);
    expect(await db.movement.findUniqueOrThrow({ where: { id: result.movementIds[0] } })).toMatchObject({
      occurredAt: new Date(result.occurredAt), accountFromId: accountId, bucketId: null, source: "contact_settlement",
    });
    expect(await db.recovery.findFirst({ where: { movementId: original.id } })).toMatchObject({
      status: "settled", settlementKind: "netting", settlementMovementId: null,
    });
    expect(await balance()).toMatchObject({ debt: "0", credit: "0" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("975");
    expect((await bucketAvailableFor(db, bucketId)).toString()).toBe(before);
    expect((await accountBalanceFor(db, card.account.id)).toString()).toBe("90");
    expect(await db.contactSettlement.count()).toBe(1);
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      ...request, payment: { ...input, occurredAt: "2025-05-16" },
    })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("preserves open credit when not netting and rejects a stale preview before any debit", async () => {
    await appendContactLedgerEntry(db, userId, { contactId, currency: "ARS", amount: "70", description: "Example receivable" });
    await createMovement(db, userId, { type: "contact_expense", contactId, bucketId, amount: "50", bucketAmount: "50", occurredAt: "2025-05-14T12:00:00-03:00" });
    const input = {
      contactId, accountId, currency: "ARS", amount: "50", netMutual: false,
      occurredAt: "2025-05-15T09:30:00-03:00", reason: "Example separate payment", clientMutationId: randomUUID(),
    };
    const preview = await handleToolCall(db, userId, "preview_contact_payment", input);
    expect(preview).toMatchObject({ reciprocalOffset: "0", payableAfter: "0", receivableAfter: "70" });
    await appendContactLedgerEntry(db, userId, { contactId, currency: "ARS", amount: "5", description: "Another receivable" });
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      payment: input, previewToken: preview.previewToken,
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("1000");
    const fresh = await handleToolCall(db, userId, "preview_contact_payment", input);
    await handleToolCall(db, userId, "confirm_contact_payment", { payment: fresh.payment, previewToken: fresh.previewToken });
    expect(await balance()).toMatchObject({ debt: "0", credit: "75" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("950");
  });
  it("rejects a later receivable when offsetting an older payment, including at confirmation", async () => {
    await db.contact.update({ where: { id: contactId }, data: { name: "Example payee", normalizedName: "example payee" } });
    const input = {
      contactId, accountId, currency: "ARS", amount: "40", netMutual: true,
      occurredAt: "2025-05-15T09:00:00-03:00", reason: "Example earlier payment", clientMutationId: randomUUID(),
    };
    await createMovement(db, userId, {
      type: "contact_expense", contactId, bucketId, amount: "60", bucketAmount: "60",
      occurredAt: "2025-05-14T12:00:00-03:00",
    });
    await createMovement(db, userId, {
      type: "expense", accountFromId: accountId, bucketId, amountFrom: "30", bucketAmount: "10",
      sharedWith: "Example payee", occurredAt: "2025-05-14T18:00:00-03:00",
    });
    const preview = await handleToolCall(db, userId, "preview_contact_payment", input);
    expect(preview).toMatchObject({ reciprocalOffset: "20", payableAfter: "0" });
    await createMovement(db, userId, {
      type: "expense", accountFromId: accountId, bucketId, amountFrom: "50", bucketAmount: "10",
      sharedWith: "Example payee", occurredAt: "2025-05-15T10:00:00-03:00",
    });
    await expect(handleToolCall(db, userId, "preview_contact_payment", input)).rejects.toMatchObject({
      code: "CONFLICT", message: expect.stringContaining("posteriores"),
    });
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      payment: preview.payment, previewToken: preview.previewToken,
    })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("posteriores") });
    expect(await db.contactSettlement.count()).toBe(0);
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("920");
    expect(await balance()).toMatchObject({ debt: "60", credit: "60" });

    const cashOnly = await handleToolCall(db, userId, "preview_contact_payment", { ...input, netMutual: false });
    await handleToolCall(db, userId, "confirm_contact_payment", { payment: cashOnly.payment, previewToken: cashOnly.previewToken });
    expect(await balance()).toMatchObject({ debt: "20", credit: "60" });
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("880");
  });

  it.each([false, true])("rejects a later payable before writing with netMutual=%s", async (netMutual) => {
    await db.user.update({ where: { id: userId }, data: { timezone: "America/Argentina/Buenos_Aires" } });
    const input = {
      contactId, accountId, currency: "ARS", amount: "30", netMutual,
      occurredAt: "2025-05-15", reason: "Example earlier payment", clientMutationId: randomUUID(),
    };
    await createMovement(db, userId, {
      type: "contact_expense", contactId, bucketId, amount: "30", bucketAmount: "30",
      occurredAt: "2025-05-15T22:45:00-03:00",
    });
    const preview = await handleToolCall(db, userId, "preview_contact_payment", input);
    await createMovement(db, userId, {
      type: "contact_expense", contactId, bucketId, amount: "20", bucketAmount: "20",
      occurredAt: "2025-05-16T00:00:00-03:00",
    });
    await expect(handleToolCall(db, userId, "preview_contact_payment", {
      ...input, amount: "50",
    })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("posteriores") });
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      payment: preview.payment, previewToken: preview.previewToken,
    })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("posteriores") });
    expect(await db.contactSettlement.count()).toBe(0);
    expect((await accountBalanceFor(db, accountId)).toString()).toBe("1000");
    expect(await balance()).toMatchObject({ debt: "50" });
  });
});
