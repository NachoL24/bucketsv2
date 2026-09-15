import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import {
  appendContactLedgerEntry,
  createContact,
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
});
