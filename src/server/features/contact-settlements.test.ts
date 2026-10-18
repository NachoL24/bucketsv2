import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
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
