import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import {
  appendContactLedgerEntry,
  createContact,
  getContactDetail,
  listContactsWithBalances,
} from "./contacts";

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "contacts@buckets.app", passwordHash: "x" } })).id;
  otherUserId = (await db.user.create({ data: { email: "other-contacts@buckets.app", passwordHash: "x" } })).id;
});

describe("contacts current account", () => {
  it("returns a JSON-safe receipt for a manually registered balance", async () => {
    const contact = await createContact(db, userId, "Test contact");
    const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
    const receipt = await appRouter.createCaller(ctx).contact.appendEntry({
      contactId: contact.id, currency: "ARS", amount: "125.25", description: "Synthetic shared expense",
    });
    expect(JSON.parse(JSON.stringify(receipt))).toEqual({ id: expect.any(String) });
    expect(await db.contactLedgerEntry.count({ where: { contactId: contact.id } })).toBe(1);
    expect(await db.movement.count({ where: { userId } })).toBe(0);
  });

  it("creates one canonical contact per user", async () => {
    const cami = await createContact(db, userId, "  Cami  ");
    expect(cami.name).toBe("Cami");
    expect(cami.normalizedName).toBe("cami");
    await expect(createContact(db, userId, "CAMI")).rejects.toThrow(/contacto/i);
    await expect(createContact(db, userId, "   ")).rejects.toThrow(/nombre/i);
    await expect(createContact(db, otherUserId, "Cami")).resolves.toMatchObject({ name: "Cami" });
  });

  it("shows the signed net separately for ARS and USD", async () => {
    const cami = await createContact(db, userId, "Cami");
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "ARS", amount: "40640.416", description: "Supermercado" });
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "ARS", amount: "-10000", description: "Cami pagó mi parte" });
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "USD", amount: "25", description: "Cena" });

    await expect(listContactsWithBalances(db, userId)).resolves.toEqual([
      expect.objectContaining({
        id: cami.id,
        name: "Cami",
        balances: [
          { currency: "ARS", amount: "30640.416", direction: "contact_owes_user" },
          { currency: "USD", amount: "25", direction: "contact_owes_user" },
        ],
      }),
    ]);
  });

  it("does not allow another user or an archived contact to receive an entry", async () => {
    const cami = await createContact(db, userId, "Cami");
    await expect(appendContactLedgerEntry(db, otherUserId, { contactId: cami.id, currency: "ARS", amount: "1" })).rejects.toThrow(/contacto/i);
    await db.contact.update({ where: { id: cami.id }, data: { archivedAt: new Date() } });
    await expect(appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "ARS", amount: "1" })).rejects.toThrow(/archivado/i);
  });

  it("returns an immutable timeline with a per-currency running balance", async () => {
    const cami = await createContact(db, userId, "Cami");
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "ARS", amount: "100", description: "Cena" });
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "USD", amount: "10", description: "Suscripción" });
    await appendContactLedgerEntry(db, userId, { contactId: cami.id, currency: "ARS", amount: "-40", description: "Transferencia" });

    await expect(getContactDetail(db, userId, cami.id)).resolves.toMatchObject({
      id: cami.id,
      name: "Cami",
      entries: [
        { currency: "ARS", amount: "100", description: "Cena", balanceAfter: "100" },
        { currency: "USD", amount: "10", description: "Suscripción", balanceAfter: "10" },
        { currency: "ARS", amount: "-40", description: "Transferencia", balanceAfter: "60" },
      ],
    });
  });

  it("uses the monotonic ledger sequence when entries share the same timestamp", async () => {
    const cami = await createContact(db, userId, "Cami");
    const createdAt = new Date("2026-09-21T12:00:00.000Z");
    await db.contactLedgerEntry.create({ data: { contactId: cami.id, userId, currency: "ARS", amount: "100", createdAt } });
    await db.contactLedgerEntry.create({ data: { contactId: cami.id, userId, currency: "ARS", amount: "-40", createdAt } });

    const detail = await getContactDetail(db, userId, cami.id);
    expect(detail.entries.map((entry) => entry.amount)).toEqual(["100", "-40"]);
    expect(detail.entries.map((entry) => entry.balanceAfter)).toEqual(["100", "60"]);
  });

  it("does not reveal another user's contact timeline", async () => {
    const cami = await createContact(db, userId, "Cami");
    await expect(getContactDetail(db, otherUserId, cami.id)).rejects.toThrow(/contacto/i);
  });
});
