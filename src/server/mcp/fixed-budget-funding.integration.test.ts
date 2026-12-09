import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { createCreditCard } from "@/server/services/credit-cards";
import { accountBalanceFor } from "@/server/services/bucket-queries";
import { resetDb } from "@/test/reset-db";
import { handleToolCall } from "./tools";

let userId: string, walletId: string, bankId: string, cardId: string, paymentBucketId: string;
let travelId: string, emergencyId: string;
const scopes = ["buckets:read", "buckets:write"];
const call = (name: string, args: Record<string, unknown>) => handleToolCall(db, userId, name, args, scopes);
const protection = () => ({ protectedAccountIds: [], protectedBuckets: [{ bucketId: emergencyId }] });
const budget = () => call("get_spendable_budget", protection());
const preview = (amountArs: string) => call("preview_fixed_budget_funding", {
  ...protection(), allocations: [{ bucketId: travelId, amountArs }],
});
const movements = () => db.movement.count({ where: { userId } });
const ledger = async () => ({
  movements: await movements(),
  funding: await db.bucketPeriod.findMany({ where: { bucket: { userId } }, orderBy: { id: "asc" } }),
  wallet: (await accountBalanceFor(db, walletId, userId)).toString(),
  bank: (await accountBalanceFor(db, bankId, userId)).toString(),
  card: (await accountBalanceFor(db, cardId, userId)).toString(),
});

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "fixed-funding@example.test", passwordHash: "x", fxRateUsdArs: "1745" } })).id;
  walletId = (await db.account.create({ data: { userId, name: "USD wallet", type: "wallet", currency: "USD" } })).id;
  bankId = (await db.account.create({ data: { userId, name: "ARS bank", type: "bank", currency: "ARS" } })).id;
  const card = await createCreditCard(db, userId, { name: "Test Visa", currency: "ARS" });
  cardId = card.account.id;
  paymentBucketId = card.paymentBucket.id;
  travelId = (await db.bucket.create({ data: { userId, name: "Trip", currency: "ARS" } })).id;
  emergencyId = (await db.bucket.create({ data: { userId, name: "Emergency", currency: "USD" } })).id;
  await call("create_movement", { type: "income", accountToId: walletId, amountTo: "2000" });
  await call("fund_bucket", { bucketId: emergencyId, amount: "1000" });
});

describe("fixed-budget funding through MCP, temporary PostgreSQL", () => {
  it("keeps a preview fixed after FX changes and never writes funding, movements or balances", async () => {
    const before = await ledger();
    expect(await preview("250000")).toMatchObject({
      canApply: true, toAssignBeforeArs: "1745000", toAssignAfterArs: "1495000",
      buckets: [{ plannedAfterArs: "250000" }],
    });
    await call("set_fx_rate", { rate: "1700" });
    expect(await preview("250000")).toMatchObject({
      canApply: true, toAssignBeforeArs: "1700000", toAssignAfterArs: "1450000",
      buckets: [{ plannedAfterArs: "250000" }],
    });
    expect(await preview("1800000")).toMatchObject({
      canApply: false, toAssignAfterArs: "0", missingCoverageArs: "100000",
      buckets: [{ plannedAfterArs: "1800000", spendableAfterArs: null }],
    });
    expect(await ledger()).toEqual(before);
    expect(await budget()).toMatchObject({
      toAssignArs: "1700000", deductions: { protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
  });

  it("exposes why the legacy ARS fund write cannot stand in for fixed-budget funding", async () => {
    await call("set_fx_rate", { rate: "1700" });
    // Legacy control, NOT an implementation of the new preview. A firm ARS
    // reserve can appear when the only operating cash is still in USD.
    await call("fund_bucket", { bucketId: travelId, amount: "250000", sourceCurrency: "ARS" });
    const funded = await budget();
    expect(funded.toAssignArs).toBe("1450000");
    await call("create_movement", { type: "credit_expense", accountToId: cardId, bucketId: travelId, amountTo: "250000" });
    expect(await budget()).toMatchObject({
      toAssignArs: funded.toAssignArs, deductions: { postedCardDebtArs: "250000", protectedArs: "1700000" },
      buckets: [{ id: travelId, spendableArs: "0" }],
    });
    const reserve = await call("get_bucket_detail", { id: paymentBucketId });
    expect(reserve.firm).toBe("250000");
    const payment = { accountFromId: bankId, accountToId: cardId, amount: "250000", occurredAt: new Date().toISOString() };
    expect(await call("preview_card_payment", payment)).toMatchObject({ insufficientAccount: true, before: { account: "0", debt: "250000" } });

    // Once the actual exchange has been recorded, the existing payment path
    // uses real pesos; cash and debt fall together, without a second deduction.
    await call("create_movement", { type: "exchange", accountFromId: walletId, accountToId: bankId,
      amountFrom: "150", amountTo: "255000", rate: "1700" });
    const ready = await call("preview_card_payment", payment);
    expect(ready).toMatchObject({ insufficientAccount: false, before: { account: "255000" } });
    expect((await budget()).toAssignArs).toBe(funded.toAssignArs);
    const request = { ...payment, previewToken: ready.previewToken, clientMutationId: randomUUID() };
    const registered = await call("register_card_payment", request);
    expect((await call("register_card_payment", request)).movementId).toBe(registered.movementId);
    expect(await budget()).toMatchObject({
      toAssignArs: funded.toAssignArs, deductions: { postedCardDebtArs: "0", protectedArs: "1700000" },
    });
    expect(await ledger()).toMatchObject({ wallet: "1850", bank: "5000", card: "0" });
  });
});
