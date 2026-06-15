import { describe, it, expect, beforeEach } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createMovement } from "@/server/services/movements";
import { accountBalanceFor } from "@/server/services/balances";
import { createCreditCard } from "@/server/services/credit-cards";

let userId: string;

beforeEach(async () => {
  await resetDb();
  const u = await db.user.create({
    data: { email: "nacho@buckets.app", passwordHash: "x" },
  });
  userId = u.id;
});

async function realAccount(currency: "ARS" | "USD" = "ARS") {
  return db.account.create({
    data: { userId, name: "Galicia", type: "bank", currency },
  });
}

describe("createMovement: adjustment", () => {
  it("delta positivo entra por accountTo y sube el balance", async () => {
    const acc = await realAccount();
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "10000",
    });

    expect(mov.type).toBe("adjustment");
    expect(mov.accountToId).toBe(acc.id);
    expect(mov.amountTo?.toString()).toBe("10000");
    expect(mov.currencyTo).toBe("ARS");
    expect(mov.accountFromId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("10000");
  });

  it("delta negativo sale por accountFrom y baja el balance", async () => {
    const acc = await realAccount();
    await createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "10000" });
    const mov = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "-3000",
    });

    expect(mov.accountFromId).toBe(acc.id);
    expect(mov.amountFrom?.toString()).toBe("3000");
    expect(mov.currencyFrom).toBe("ARS");
    expect(mov.accountToId).toBeNull();
    expect((await accountBalanceFor(db, acc.id)).toString()).toBe("7000");
  });

  it("rechaza delta cero", async () => {
    const acc = await realAccount();
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: acc.id, delta: "0" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rechaza ajustar una tarjeta de crédito", async () => {
    const { account: card } = await createCreditCard(db, userId, { name: "Visa", currency: "ARS" });
    await expect(
      createMovement(db, userId, { type: "adjustment", accountId: card.id, delta: "5000" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("propaga la moneda de la cuenta (USD)", async () => {
    const acc = await realAccount("USD");
    const pos = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "200",
    });
    expect(pos.currencyTo).toBe("USD");

    const neg = await createMovement(db, userId, {
      type: "adjustment",
      accountId: acc.id,
      delta: "-50",
    });
    expect(neg.currencyFrom).toBe("USD");
  });
});
