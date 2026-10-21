import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { featureHandlers } from "./registry";

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  const [user, other] = await Promise.all([
    db.user.create({ data: { email: "details-owner@example.test", passwordHash: "x" } }),
    db.user.create({ data: { email: "details-other@example.test", passwordHash: "x" } }),
  ]);
  userId = user.id;
  otherUserId = other.id;
});

describe("authenticated account and bucket detail features", () => {
  it("preserves the account detail DTO while excluding movements owned by another user", async () => {
    const account = await db.account.create({
      data: { userId, name: "Banco", type: "bank", currency: "ARS" },
    });
    await db.movement.create({
      data: {
        userId,
        type: "income",
        occurredAt: new Date("2026-08-01T12:00:00.000Z"),
        description: "Sueldo",
        accountToId: account.id,
        amountTo: "1250.50",
        currencyTo: "ARS",
      },
    });
    await db.movement.create({
      data: {
        userId: otherUserId,
        type: "income",
        occurredAt: new Date("2026-08-02T12:00:00.000Z"),
        description: "Foreign row must not leak",
        accountToId: account.id,
        amountTo: "9999",
        currencyTo: "ARS",
      },
    });

    const detail = await featureHandlers(db, userId).accountDetail({ id: account.id });

    expect(detail).toMatchObject({
      id: account.id,
      name: "Banco",
      type: "bank",
      currency: "ARS",
      balance: "1250.5",
    });
    expect(detail.movements).toHaveLength(1);
    expect(detail.movements[0]).toMatchObject({
      description: "Sueldo",
      amount: "1250.5",
      currency: "ARS",
      counterpartAccountName: null,
      counterpartBucketName: null,
    });
  });

  it("preserves the rich bucket detail DTO and excludes foreign-user ledger rows", async () => {
    const bucket = await db.bucket.create({
      data: {
        userId,
        name: "Comida",
        currency: "ARS",
        monthlyTarget: "5000",
        goalTarget: "20000",
        goalDeadline: new Date("2027-04-15T00:00:00.000Z"),
      },
    });
    await db.bucketPeriod.create({
      data: {
        bucketId: bucket.id,
        periodStart: new Date("2026-10-01T00:00:00.000Z"),
        allocated: "1000",
        sourceCurrency: "ARS",
      },
    });
    await db.movement.create({
      data: {
        userId,
        type: "expense",
        occurredAt: new Date("2026-10-02T12:00:00.000Z"),
        description: "Compra",
        amountFrom: "200",
        currencyFrom: "ARS",
        bucketId: bucket.id,
        bucketDelta: "-200",
      },
    });
    await db.movement.create({
      data: {
        userId: otherUserId,
        type: "expense",
        occurredAt: new Date("2026-10-03T12:00:00.000Z"),
        description: "Foreign row must not leak",
        amountFrom: "700",
        currencyFrom: "ARS",
        bucketId: bucket.id,
        bucketDelta: "-700",
      },
    });

    const detail = await featureHandlers(db, userId).bucketDetail({ id: bucket.id });

    expect(detail).toMatchObject({
      id: bucket.id,
      name: "Comida",
      currency: "ARS",
      monthlyTarget: "5000",
      goalTarget: "20000",
      goalDeadline: "2027-04-15",
      available: "800",
      isPaymentBucket: false,
      firm: "800",
    });
    expect(detail.movements).toHaveLength(1);
    expect(detail.movements[0]).toMatchObject({ description: "Compra", firmDelta: "-200" });
  });

  it("does not expose detail rows belonging to another authenticated owner", async () => {
    const foreignAccount = await db.account.create({
      data: { userId: otherUserId, name: "Privada", type: "bank", currency: "USD" },
    });
    const foreignBucket = await db.bucket.create({
      data: { userId: otherUserId, name: "Privado", currency: "USD" },
    });

    await expect(featureHandlers(db, userId).accountDetail({ id: foreignAccount.id })).rejects.toThrow(
      "Cuenta no encontrada",
    );
    await expect(featureHandlers(db, userId).bucketDetail({ id: foreignBucket.id })).rejects.toThrow(
      "Bucket no encontrado",
    );
  });
});
