import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { money } from "@/lib/money";
import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { featureHandlers } from "@/server/features/registry";
import { handleToolCall } from "@/server/mcp/tools";
import { requiredToolScope } from "@/server/mcp/scopes";
import { bucketPaymentReleaseInput } from "@/server/features/bucket-contracts";
import { bucketSlicesFor } from "./bucket-queries";
import { currentPeriodStart } from "./buckets";
import { deleteMovement } from "./movement-delete";
import { paymentCover } from "./payment-bucket";
import { PAYMENT_RESERVE_RELEASE, previewPaymentRelease, releasePaymentReserve, type PaymentReleasePreview } from "./payment-reserve-release";

beforeEach(resetDb);
async function fixture(currency: "ARS" | "USD" = "ARS") {
  const user = await db.user.create({ data: { email: `${randomUUID()}@reserve.example.test`, passwordHash: "test", fxRateUsdArs: "1500" } });
  const api = appRouter.createCaller(await createTRPCContext({ session: { user: { id: user.id }, expires: "2099-01-01" } }));
  const bankArs = await api.account.create({ name: "Synthetic pesos", type: "bank", currency: "ARS", initialBalance: "900000" });
  const bankUsd = await api.account.create({ name: "Synthetic dollars", type: "bank", currency: "USD", initialBalance: "1000" });
  const { account: card, paymentBucket: bucket } = await api.account.createCreditCard({ name: "Synthetic card", currency });
  const category = await api.bucket.create({ name: "Synthetic purchases", currency });
  await api.movement.create({ type: "credit_expense", accountToId: card.id, bucketId: category.id, amountTo: currency === "ARS" ? "650001.23" : "100" });
  const sourceCurrency = currency === "ARS" ? "USD" as const : "ARS" as const;
  await db.bucketPeriod.create({ data: {
    bucketId: bucket.id, periodStart: currentPeriodStart(), sourceCurrency,
    allocated: currency === "ARS" ? "700.1234" : "200000",
  } });
  const target = { bucketId: bucket.id, sourceCurrency };
  const preview = await previewPaymentRelease(db, user.id, target);
  const input = (p: PaymentReleasePreview = preview) => ({ ...target, amount: p.maxRelease, previewToken: p.previewToken, clientMutationId: randomUUID() });
  return { user, api, bankArs, bankUsd, card, bucket, category, target, preview, input };
}

describe("reviewed payment reserve release", () => {
  it.each(["service", "tRPC", "mobile", "MCP"])("%s releases nominal USD without changing accounts, debt, ARS or net worth", async via => {
    const f = await fixture();
    const before = await f.api.overview.get();
    const input = { ...f.input(), amount: "100.0001" };
    const handlers = featureHandlers(db, f.user.id);
    const p = via === "mobile" ? await handlers.bucketPreviewPaymentRelease(f.target)
      : via === "MCP" ? await handleToolCall(db, f.user.id, "preview_payment_reserve_release", f.target, ["buckets:read"])
      : await f.api.bucket.previewPaymentRelease(f.target);
    expect(p).toEqual(f.preview);
    const result = via === "service" ? await releasePaymentReserve(db, f.user.id, input)
      : via === "tRPC" ? await f.api.bucket.releasePaymentReserve(input)
      : via === "mobile" ? await handlers.bucketReleasePaymentReserve(input)
      : await handleToolCall(db, f.user.id, "release_payment_reserve", input, ["buckets:write"]);
    expect(result).toMatchObject({ releasedAmount: "100.0001", before: { reserved: "700.1234" }, after: { reserved: "600.1233" } });
    const after = await f.api.overview.get();
    expect(after.accounts).toEqual(before.accounts);
    expect(after.netWorth).toEqual(before.netWorth);
    expect(after.toAssign.find(x => x.currency === "ARS")).toEqual(before.toAssign.find(x => x.currency === "ARS"));
    expect(money(after.toAssign.find(x => x.currency === "USD")!.amount).minus(before.toAssign.find(x => x.currency === "USD")!.amount).toString()).toBe("100.0001");
    expect(after.reconciliation.every(row => row.isReconciled)).toBe(true);
    const receipt = await db.movement.findFirstOrThrow({ where: { userId: f.user.id, source: PAYMENT_RESERVE_RELEASE } });
    expect(receipt).toMatchObject({ type: "bucket_transfer", accountFromId: null, accountToId: null, amountFrom: null, amountTo: null, reserveCurrency: "USD" });
    expect(JSON.parse(receipt.notes!).result).toEqual(result);
    const detail = await f.api.bucket.detail({ id: f.bucket.id });
    expect(detail.movements.find(movement => movement.id === receipt.id)).toMatchObject({ firmDelta: null, reserveDelta: "-100.0001", reserveCurrency: "USD" });
    const mcpDetail = await handleToolCall(db, f.user.id, "get_bucket_detail", { id: f.bucket.id }, ["buckets:read"]) as typeof detail;
    expect(mcpDetail.movements.find(movement => movement.id === receipt.id)).toMatchObject({ firmDelta: null, reserveDelta: "-100.0001", reserveCurrency: "USD" });
    await expect(deleteMovement(db, f.user.id, receipt.id)).rejects.toThrow("conserva para auditoría");
  });

  it("releases the exact conservative ceiling and rejects even 0.0001 above it", async () => {
    const f = await fixture();
    expect(f.preview.maxRelease).toBe("266.7892");
    await expect(releasePaymentReserve(db, f.user.id, { ...f.input(), amount: "266.7893" })).rejects.toThrow("hasta");
    const r = await releasePaymentReserve(db, f.user.id, f.input());
    expect(r.after.reserved).toBe("433.3342");
    expect(r.after.maxRelease).toBe("0");
    expect(money(r.after.coverage!).gte(r.after.debt)).toBe(true);
  });

  it("supports a USD card with nominal ARS reserve", async () => {
    const f = await fixture("USD");
    expect(f.preview.maxRelease).toBe("50000");
    const r = await releasePaymentReserve(db, f.user.id, f.input());
    expect(r).toMatchObject({ sourceCurrency: "ARS", releasedAmount: "50000", after: { reserved: "150000", coverage: "100" } });
  });

  it("serializes duplicate retry keys and replays the original receipt after later state changes", async () => {
    const f = await fixture(), input = f.input();
    const [a, b] = await Promise.all([releasePaymentReserve(db, f.user.id, input), releasePaymentReserve(db, f.user.id, input)]);
    expect(a).toEqual(b);
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: "1450" } });
    expect(await releasePaymentReserve(db, f.user.id, input)).toEqual(a);
    await db.bucket.update({ where: { id: f.bucket.id }, data: { archivedAt: new Date() } });
    await db.account.update({ where: { id: f.card.id }, data: { archivedAt: new Date() } });
    expect(await releasePaymentReserve(db, f.user.id, input)).toEqual(a);
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_RESERVE_RELEASE } })).toBe(1);
    await expect(releasePaymentReserve(db, f.user.id, { ...input, amount: "1" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("serializes different keys using one preview, so only one release can spend the excess", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([releasePaymentReserve(db, f.user.id, f.input()), releasePaymentReserve(db, f.user.id, f.input())]);
    expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const failure = results.find(x => x.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ code: "CONFLICT" });
    expect((await bucketSlicesFor(db, f.bucket.id, f.user.id)).reserves.USD.toString()).toBe("433.3342");
  });

  it.each(["debt", "reserve", "quote"])("requires a fresh preview after a %s change", async change => {
    const f = await fixture();
    if (change === "debt") await f.api.movement.create({ type: "credit_expense", accountToId: f.card.id, bucketId: f.category.id, amountTo: "1000" });
    if (change === "reserve") await paymentCover(db, f.user.id, { bucketId: f.bucket.id, amount: "1000" });
    if (change === "quote") await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: "1400" } });
    await expect(releasePaymentReserve(db, f.user.id, f.input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_RESERVE_RELEASE } })).toBe(0);
  });

  it("serializes a concurrent card expense and release without losing either effect", async () => {
    const f = await fixture();
    const [release, expense] = await Promise.allSettled([
      releasePaymentReserve(db, f.user.id, f.input()),
      f.api.movement.create({ type: "credit_expense", accountToId: f.card.id, bucketId: f.category.id, amountTo: "1000" }),
    ]);
    expect(expense.status).toBe("fulfilled");
    const now = await previewPaymentRelease(db, f.user.id, f.target);
    expect(now.debt).toBe("651001.23");
    if (release.status === "fulfilled") expect(now.reserved).toBe("433.3342");
    else {
      expect(release.reason).toMatchObject({ code: "CONFLICT" });
      expect(now.reserved).toBe("700.1234");
    }
  });

  it("blocks missing reference FX but allows a full foreign release after firm coverage", async () => {
    const f = await fixture();
    await db.user.update({ where: { id: f.user.id }, data: { fxRateUsdArs: null } });
    const missing = await previewPaymentRelease(db, f.user.id, f.target);
    expect(missing).toMatchObject({ maxRelease: "0", status: "missing_fx" });
    await expect(releasePaymentReserve(db, f.user.id, { ...f.input(missing), amount: "1" })).rejects.toThrow("cotización válida");
    await paymentCover(db, f.user.id, { bucketId: f.bucket.id, amount: "650001.23" });
    const full = await previewPaymentRelease(db, f.user.id, f.target);
    expect(full).toMatchObject({ maxRelease: "700.1234", usesEstimate: false });
    expect((await releasePaymentReserve(db, f.user.id, f.input(full))).after.reserved).toBe("0");
  });

  it("rejects other users, same-currency requests and archived resources", async () => {
    const f = await fixture();
    const other = await db.user.create({ data: { email: `${randomUUID()}@other.example.test`, passwordHash: "test" } });
    await expect(previewPaymentRelease(db, other.id, f.target)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(releasePaymentReserve(db, other.id, f.input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(previewPaymentRelease(db, f.user.id, { ...f.target, sourceCurrency: "ARS" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await db.bucket.update({ where: { id: f.bucket.id }, data: { archivedAt: new Date() } });
    await expect(releasePaymentReserve(db, f.user.id, f.input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await db.bucket.update({ where: { id: f.bucket.id }, data: { archivedAt: null } });
    await db.account.update({ where: { id: f.card.id }, data: { archivedAt: new Date() } });
    await expect(previewPaymentRelease(db, f.user.id, f.target)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rolls back the budget entry if saving its audit receipt fails", async () => {
    const f = await fixture();
    const failing = db.$extends({ query: { movement: { update: async ({ args, query }) => {
      if (args.data.notes) throw new Error("Synthetic receipt failure");
      return query(args);
    } } } });
    await expect(releasePaymentReserve(failing as unknown as PrismaClient, f.user.id, f.input())).rejects.toThrow("Synthetic receipt failure");
    expect(await previewPaymentRelease(db, f.user.id, f.target)).toEqual(f.preview);
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_RESERVE_RELEASE } })).toBe(0);
  });

  it("validates transport-independent precision and scopes before touching data", async () => {
    const input = { bucketId: randomUUID(), sourceCurrency: "USD", previewToken: "a".repeat(64), clientMutationId: randomUUID() };
    for (const amount of ["0", "-1", "0.00001", "NaN", "Infinity", "100000000000000", "1e3"]) {
      expect(bucketPaymentReleaseInput.safeParse({ ...input, amount }).success).toBe(false);
    }
    expect(requiredToolScope("preview_payment_reserve_release")).toBe("buckets:read");
    expect(requiredToolScope("release_payment_reserve")).toBe("buckets:write");
    const noDb = new Proxy({}, { get() { throw new Error("Unexpected DB access"); } }) as PrismaClient;
    await expect(handleToolCall(noDb, "user", "release_payment_reserve", {}, ["buckets:read"])).rejects.toMatchObject({ scope: "buckets:write" });
    await expect(handleToolCall(noDb, "user", "preview_payment_reserve_release", {}, [])).rejects.toMatchObject({ scope: "buckets:read" });
  });
});
