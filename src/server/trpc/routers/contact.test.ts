import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/router";

async function caller(userId: string) {
  const ctx = await createTRPCContext({ session: { user: { id: userId }, expires: "2099-01-01" } });
  return appRouter.createCaller(ctx);
}

let userId: string;

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "contact-router@buckets.app", passwordHash: "x" } })).id;
});

describe("contact router", () => {
  it("creates a contact and exposes its per-currency signed current account", async () => {
    const api = await caller(userId);
    const cami = await api.contact.create({ name: "Cami" });
    await api.contact.appendEntry({ contactId: cami.id, currency: "ARS", amount: "100" });
    await api.contact.appendEntry({ contactId: cami.id, currency: "ARS", amount: "-40" });
    await api.contact.appendEntry({ contactId: cami.id, currency: "USD", amount: "10" });

    await expect(api.contact.list()).resolves.toEqual([
      expect.objectContaining({
        id: cami.id,
        balances: [
          { currency: "ARS", amount: "60", direction: "contact_owes_user" },
          { currency: "USD", amount: "10", direction: "contact_owes_user" },
        ],
      }),
    ]);
  });

  it("returns only the caller's contact timeline", async () => {
    const api = await caller(userId);
    const cami = await api.contact.create({ name: "Cami" });
    await api.contact.appendEntry({ contactId: cami.id, currency: "ARS", amount: "100", description: "Cena" });
    await api.contact.appendEntry({ contactId: cami.id, currency: "ARS", amount: "-25", description: "Cobro" });

    await expect(api.contact.detail({ contactId: cami.id })).resolves.toMatchObject({
      id: cami.id,
      entries: [
        { amount: "100", balanceAfter: "100" },
        { amount: "-25", balanceAfter: "75" },
      ],
    });
  });

  it("does not expose a contact timeline to a different user", async () => {
    const api = await caller(userId);
    const cami = await api.contact.create({ name: "Cami" });
    const other = await caller((await db.user.create({ data: { email: "other-router@buckets.app", passwordHash: "x" } })).id);
    await expect(other.contact.detail({ contactId: cami.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
