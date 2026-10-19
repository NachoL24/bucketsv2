import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { featureHandlers } from "./registry";
import { createMovement } from "@/server/services/movements";

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  const [user, other] = await Promise.all([
    db.user.create({ data: { email: "bucket-feature@example.test", passwordHash: "x" } }),
    db.user.create({ data: { email: "other-bucket-feature@example.test", passwordHash: "x" } }),
  ]);
  userId = user.id;
  otherUserId = other.id;
});

describe("bucket feature actions", () => {
  it("clears, preserves, and replaces a goal deadline with explicit patch semantics", async () => {
    const handlers = featureHandlers(db, userId);
    const bucket = await handlers.bucketCreate({
      name: "Meta",
      currency: "ARS",
      goalTarget: "1000",
      goalDeadline: "2027-04-15",
    });

    const unchanged = await handlers.bucketUpdate({ id: bucket.id, name: "Meta edit" });
    expect(unchanged.goalDeadline?.toISOString().slice(0, 10)).toBe("2027-04-15");

    await expect(handlers.bucketUpdate({ id: bucket.id, goalDeadline: null })).resolves.toMatchObject({
      goalDeadline: null,
    });

    const replaced = await handlers.bucketUpdate({ id: bucket.id, goalDeadline: "2027-05-01" });
    expect(replaced.goalDeadline?.toISOString().slice(0, 10)).toBe("2027-05-01");
  });

  it("creates, funds, reassigns, and withdraws allocations using the same-period rules", async () => {
    const handlers = featureHandlers(db, userId);
    const source = await handlers.bucketCreate({ name: "Ahorro", currency: "ARS", monthlyTarget: "1000" });
    const target = await handlers.bucketCreate({ name: "Viaje", currency: "ARS" });
    await handlers.bucketFund({ bucketId: source.id, amount: "1000" });
    await handlers.bucketReassign({ fromId: source.id, toId: target.id, amount: "250" });

    expect((await handlers.bucketDetail({ id: source.id })).available).toBe("750");
    expect((await handlers.bucketDetail({ id: target.id })).available).toBe("250");

    await handlers.bucketWithdraw({ bucketId: source.id, sourceCurrency: "ARS", amount: "100" });
    expect((await handlers.bucketDetail({ id: source.id })).available).toBe("650");
    await expect(
      handlers.bucketWithdraw({ bucketId: source.id, sourceCurrency: "ARS", amount: "651" }),
    ).rejects.toThrow("No podés sacar más del saldo disponible");
    await expect(handlers.bucketReassign({ fromId: source.id, toId: source.id, amount: "1" })).rejects.toThrow(
      "Origen y destino no pueden ser el mismo bucket",
    );
  });

  it("requires a quote for foreign funding and keeps the reserve slice in its source currency", async () => {
    const handlers = featureHandlers(db, userId);
    const bucket = await handlers.bucketCreate({ name: "Fondo", currency: "ARS" });
    await expect(
      handlers.bucketFund({ bucketId: bucket.id, amount: "10", sourceCurrency: "USD" }),
    ).rejects.toThrow("necesita una cotización");
    await handlers.bucketFund({
      bucketId: bucket.id,
      amount: "10",
      sourceCurrency: "USD",
      indicativeRate: "1200",
    });
    expect(await handlers.bucketDetail({ id: bucket.id })).toMatchObject({
      available: "12000",
      slices: [{ currency: "USD", amount: "10" }],
    });
  });

  it("uses canonical payment-bucket services for coverage and protects foreign IDs", async () => {
    const handlers = featureHandlers(db, userId);
    const { account: card, paymentBucket } = await handlers.accountCreateCreditCard({
      name: "Visa",
      currency: "ARS",
    });
    const source = await handlers.bucketCreate({ name: "Reserva", currency: "ARS" });
    await handlers.bucketFund({ bucketId: source.id, amount: "1000" });
    const category = await handlers.bucketCreate({ name: "Compra", currency: "ARS" });
    await createMovement(db, userId, {
      type: "credit_expense",
      accountToId: card.id,
      bucketId: category.id,
      amountTo: "700",
    });

    const result = await handlers.bucketPaymentCover({
      bucketId: paymentBucket.id,
      amount: "400",
      fromBucketId: source.id,
    });
    expect(result.type).toBe("bucket_transfer");
    expect((await handlers.bucketDetail({ id: paymentBucket.id })).firm).toBe("400");
    await expect(
      handlers.bucketPaymentCover({ bucketId: paymentBucket.id, amount: "1", fromBucketId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toThrow("Bucket de origen no encontrado");

    const foreign = await db.bucket.create({
      data: { userId: otherUserId, name: "Privado", currency: "ARS" },
    });
    await expect(handlers.bucketArchive({ id: foreign.id })).rejects.toThrow("Bucket no encontrado");
    expect((await db.bucket.findUniqueOrThrow({ where: { id: foreign.id } })).archivedAt).toBeNull();
  });
});
