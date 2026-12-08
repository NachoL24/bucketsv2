import { beforeEach, describe, expect, it } from "vitest";
import { formatInTimeZone } from "date-fns-tz";
import { randomUUID } from "node:crypto";
import { POST } from "@/app/api/mcp/route";
import { createApiKey } from "@/server/auth/api-keys";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { allocateExchange, exchangeAllocationPreviewToken, previewExchangeAllocation, reverseExchangeAllocation } from "./fx-allocation";
import { createMovement } from "./movements";
import { deleteMovement } from "./movement-delete";
import { accountBalanceFor, bucketSlicesFor } from "./bucket-queries";
import { getOverview } from "./overview";
import { searchMovements } from "@/server/features/history";
import { createCreditCard } from "./credit-cards";
import { withdrawBucket } from "./bucket-funding";
import { bucketDetailForUser } from "./details";

let userId: string, usd: string, ars: string, bucketId: string, exchangeId: string;
beforeEach(async () => {
  await resetDb();
  const user = await db.user.create({ data: { email: "fx-fixture@example.test", passwordHash: "fixture-only", fxRateUsdArs: "1500" } });
  userId = user.id;
  usd = (await db.account.create({ data: { userId, name: "Fixture USD", type: "bank", currency: "USD" } })).id;
  ars = (await db.account.create({ data: { userId, name: "Fixture ARS", type: "bank", currency: "ARS" } })).id;
  bucketId = (await db.bucket.create({ data: { userId, name: "Fixture reserve", currency: "ARS" } })).id;
  await db.bucketPeriod.create({ data: { bucketId, periodStart: new Date("2026-01-01"), sourceCurrency: "USD", allocated: "900", indicativeRate: "1500" } });
  await createMovement(db, userId, { type: "income", accountToId: usd, amountTo: "1000" });
  exchangeId = (await createMovement(db, userId, { type: "exchange", accountFromId: usd, accountToId: ars, amountFrom: "500", amountTo: "800000" })).id;
});
const command = (amountFrom = "400") => ({ exchangeId, requestId: randomUUID(), selections: [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom }] });
const balances = async () => [(await accountBalanceFor(db, usd)).toString(), (await accountBalanceFor(db, ars)).toString()];

describe("budget-only exchange allocations on isolated PostgreSQL", () => {
  it("repairs only selected reserves, preserves both cash accounts and excludes budget legs from cash totals", async () => {
    const before = await balances();
    const preview = await previewExchangeAllocation(db, userId, command());
    expect(preview.proposedAssignedFrom).toBe("400");
    await allocateExchange(db, userId, command());
    expect(await balances()).toEqual(before);
    expect((await getOverview(db, userId)).toAssign).toEqual(expect.arrayContaining([{ currency: "USD", amount: "0" }, { currency: "ARS", amount: "160000" }]));
    const slices = await bucketSlicesFor(db, bucketId, userId);
    expect(slices.reserves.USD.toString()).toBe("500");
    expect(slices.firm.toString()).toBe("640000");
    const history = await searchMovements(db, userId, {});
    expect(history.totals).toEqual(expect.arrayContaining([expect.objectContaining({ currency: "USD", outgoing: "500", incoming: "1000" }), expect.objectContaining({ currency: "ARS", incoming: "800000" })]));
    expect(await db.movement.count({ where: { userId, type: "exchange" } })).toBe(1);
    expect((await getOverview(db, userId)).reconciliation.every(r => r.isReconciled)).toBe(true);
  });
  it("posts only the budget child at the selected local closing date and previews later balances", async () => {
    const currentMonth = formatInTimeZone(new Date(), "America/Argentina/Buenos_Aires", "yyyy-MM");
    await db.movement.update({ where: { id: exchangeId }, data: { occurredAt: new Date("2026-01-16T14:00:00Z") } });
    const input = { ...command(), budgetMonth: "2026-01" };
    const beforeCash = await balances();
    const { rawKey } = await createApiKey(db, userId, "Synthetic historical MCP key");
    const invoke = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await POST(new Request("http://localhost/api/mcp", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${rawKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
      }));
      const result = (await response.json()).result;
      expect(result.isError).not.toBe(true);
      return JSON.parse(result.content[0].text);
    };
    const { requestId, ...params } = input;
    const preview = await invoke("preview_exchange_allocation", params);
    expect(preview).toMatchObject({ exchangeMonth: "2026-01", currentMonth, budgetMonth: "2026-01" });
    const delta = { id: bucketId, slices: [{ currency: "USD", before: "900", after: "500" }, { currency: "ARS", before: "0", after: "640000" }] };
    expect(preview.monthImpact[0]).toMatchObject({ month: "2026-01", buckets: [delta] });
    expect(preview.monthImpact.at(-1)).toMatchObject({ month: currentMonth, buckets: [delta] });
    expect(await db.fxAllocation.count({ where: { userId } })).toBe(0);
    const payload = { ...params, previewToken: preview.previewToken, clientMutationId: requestId };
    const receipt = await invoke("apply_exchange_allocation", payload);
    expect(await invoke("apply_exchange_allocation", payload)).toEqual(receipt);
    const child = await db.movement.findFirstOrThrow({ where: { parentMovementId: exchangeId } });
    expect(child.occurredAt.toISOString()).toBe("2026-02-01T02:59:59.999Z");
    expect(await balances()).toEqual(beforeCash);
    expect((await previewExchangeAllocation(db, userId, { exchangeId, selections: [] })).receipts[0].budgetMonth).toBe("2026-01");
    await expect(allocateExchange(db, userId, { ...input, budgetMonth: currentMonth, previewToken: preview.previewToken })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("uses the effective opening in FX previews and keeps closed periods immutable", async () => {
    const currentMonth = formatInTimeZone(new Date(), "America/Argentina/Buenos_Aires", "yyyy-MM");
    await db.movement.update({ where: { id: exchangeId }, data: { occurredAt: new Date("2026-01-16T14:00:00Z") } });
    await db.budgetMonthClose.create({ data: {
      userId, month: "2026-01", cutoff: new Date("2026-02-01T03:00:00Z"), currency: "ARS",
      previewHash: "a".repeat(64), formatVersion: 1,
      snapshot: { offsets: [{ bucketId, currency: "USD", amount: "-300" }] },
    } });
    await expect(previewExchangeAllocation(db, userId, { ...command(), budgetMonth: "2026-01" }))
      .rejects.toThrow("ya quedó incluido en un cierre");
    const current = await previewExchangeAllocation(db, userId, { ...command(), budgetMonth: currentMonth });
    expect(current.monthImpact.at(-1)?.buckets[0].slices).toContainEqual({ currency: "USD", before: "600", after: "200" });
  });

  it("rejects months outside the interval and reserves that were not available at the historical close", async () => {
    await db.movement.update({ where: { id: exchangeId }, data: { occurredAt: new Date("2026-01-16T14:00:00Z") } });
    await db.bucketPeriod.updateMany({ where: { bucketId }, data: { periodStart: new Date("2026-02-01") } });
    const input = command();
    await expect(previewExchangeAllocation(db, userId, { ...input, budgetMonth: "2025-12" })).rejects.toThrow("entre el cambio");
    await expect(previewExchangeAllocation(db, userId, { ...input, budgetMonth: "2099-01" })).rejects.toThrow("entre el cambio");
    await expect(previewExchangeAllocation(db, userId, { ...input, budgetMonth: "2026-01" })).rejects.toThrow("al cierre de 2026-01");
    const preview = await previewExchangeAllocation(db, userId, { ...input, budgetMonth: "2026-02" });
    await expect(allocateExchange(db, userId, { ...input, budgetMonth: "2026-02" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(exchangeAllocationPreviewToken(userId, preview)).toMatch(/^[a-f0-9]{64}$/);
    expect(await db.fxAllocation.count({ where: { userId } })).toBe(0);
  });

  it("rejects a backdated allocation if it would overdraw an intervening month", async () => {
    await db.movement.update({ where: { id: exchangeId }, data: { occurredAt: new Date("2026-01-16T14:00:00Z") } });
    await db.bucketPeriod.createMany({ data: [
      { bucketId, periodStart: new Date("2026-02-01"), sourceCurrency: "USD", allocated: "-700" },
      { bucketId, periodStart: new Date("2026-03-01"), sourceCurrency: "USD", allocated: "700" },
    ] });
    const input = { ...command(), budgetMonth: "2026-01" };
    await expect(previewExchangeAllocation(db, userId, input)).rejects.toThrow("al cierre de 2026-02");
    expect(await db.fxAllocation.count({ where: { userId } })).toBe(0);
  });

  it("previews and applies an existing exchange through MCP without affecting bank balances", async () => {
    const { rawKey } = await createApiKey(db, userId, "Synthetic MCP test key");
    const request = async (method: string, params?: unknown) => {
      const response = await POST(new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${rawKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }));
      expect(response.status).toBe(200);
      return (await response.json()).result;
    };
    const invoke = (name: string, args: Record<string, unknown>) => request("tools/call", { name, arguments: args });
    expect((await request("tools/list")).tools.map((tool: { name: string }) => tool.name))
      .toEqual(expect.arrayContaining(["preview_exchange_allocation", "apply_exchange_allocation"]));

    const before = await balances();
    const { selections, requestId } = command();
    const inspected = await invoke("preview_exchange_allocation", { exchangeId });
    expect(JSON.parse(inspected.content[0].text)).toMatchObject({ previewToken: null, receipts: [] });
    const review = await invoke("preview_exchange_allocation", { exchangeId, selections });
    const { previewToken } = JSON.parse(review.content[0].text);
    expect(await db.fxAllocation.count({ where: { userId } })).toBe(0);
    const payload = { exchangeId, selections, previewToken, clientMutationId: requestId };
    const result = await invoke("apply_exchange_allocation", payload);
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ id: expect.any(String), reversed: false });
    expect(await invoke("apply_exchange_allocation", payload)).toEqual(result);
    expect((await invoke("apply_exchange_allocation", { ...payload, clientMutationId: randomUUID() })).isError).toBe(true);
    expect(await db.fxAllocation.count({ where: { userId } })).toBe(1);
    expect(await db.movement.count({ where: { userId, type: "exchange" } })).toBe(1);
    expect(await balances()).toEqual(before);
    const slices = await bucketSlicesFor(db, bucketId, userId);
    expect(slices.firm.toString()).toBe("640000");
    expect(slices.reserves.USD.toString()).toBe("500");
  });

  it("serializes duplicate submissions and rejects changed payloads with the same request UUID", async () => {
    const input = command();
    const results = await Promise.all([allocateExchange(db, userId, input), allocateExchange(db, userId, input)]);
    expect(results[0].id).toBe(results[1].id);
    expect(await db.fxAllocation.count()).toBe(1);
    await expect(allocateExchange(db, userId, { ...input, selections: [{ ...input.selections[0], amountFrom: "1" }] })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("caps concurrent batches at the account exchange amount and rolls the losing batch back", async () => {
    const result = await Promise.allSettled([allocateExchange(db, userId, command("300")), allocateExchange(db, userId, command("300"))]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.fxAllocation.count()).toBe(1);
    expect(await balances()).toEqual(["500", "800000"]);
  });
  it("serializes FX selection against withdrawing the same reserve", async () => {
    const results = await Promise.allSettled([allocateExchange(db, userId, command("400")), withdrawBucket(db, userId, { bucketId, sourceCurrency: "USD", amount: "600" })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await bucketSlicesFor(db, bucketId, userId)).reserves.USD.gte(0)).toBe(true);
    expect(await balances()).toEqual(["500", "800000"]);
  });
  it("reports the foreign reserve only on the source envelope and firm money only on the destination", async () => {
    const destination = await db.bucket.create({ data: { userId, name: "Fixture destination", currency: "ARS" } });
    await allocateExchange(db, userId, { ...command(), selections: [{ bucketFromId: bucketId, bucketToId: destination.id, amountFrom: "400" }] });
    const source = await bucketDetailForUser(db, userId, bucketId);
    const target = await bucketDetailForUser(db, userId, destination.id);
    expect(source.movements[0]).toMatchObject({ firmDelta: null, reserveDelta: "-400", reserveCurrency: "USD" });
    expect(target.movements[0]).toMatchObject({ firmDelta: "640000", reserveDelta: null, reserveCurrency: null });
    expect(await balances()).toEqual(["500", "800000"]);
  });
  it("reverses once with compensating budget legs and protects the immutable exchange history", async () => {
    const input = command(), receipt = await allocateExchange(db, userId, input);
    const child = await db.movement.findFirstOrThrow({ where: { source: "fx_allocation" } });
    await expect(deleteMovement(db, userId, child.id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(deleteMovement(db, userId, exchangeId)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await Promise.all([reverseExchangeAllocation(db, userId, receipt.id), reverseExchangeAllocation(db, userId, receipt.id)]);
    expect(await balances()).toEqual(["500", "800000"]);
    expect((await bucketSlicesFor(db, bucketId, userId)).reserves.USD.toString()).toBe("900");
    expect((await bucketSlicesFor(db, bucketId, userId)).firm.toString()).toBe("0");
    expect(await db.movement.count({ where: { source: "fx_allocation_reversal" } })).toBe(1);
    expect(await allocateExchange(db, userId, input)).toMatchObject({ reversed: true });
    await allocateExchange(db, userId, command());
    expect(await balances()).toEqual(["500", "800000"]);
  });
  it("rejects reversal after destination coverage has been consumed", async () => {
    const receipt = await allocateExchange(db, userId, command());
    await createMovement(db, userId, { type: "expense", accountFromId: ars, amountFrom: "1", bucketId });
    await expect(reverseExchangeAllocation(db, userId, receipt.id)).rejects.toThrow("ya fue utilizado");
  });
  it("enforces exchange and slice ownership without writing anything", async () => {
    const other = await db.user.create({ data: { email: "other-fx@example.test", passwordHash: "fixture-only" } });
    await expect(allocateExchange(db, other.id, command())).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreign = await db.bucket.create({ data: { userId: other.id, name: "Foreign", currency: "ARS" } });
    await expect(allocateExchange(db, userId, { ...command(), selections: [{ bucketFromId: foreign.id, bucketToId: bucketId, amountFrom: "1" }] })).rejects.toThrow("no disponible");
    expect(await db.fxAllocation.count()).toBe(0);
  });
  it("converts a payment bucket reserve without changing card debt or duplicating cash", async () => {
    const { account, paymentBucket } = await createCreditCard(db, userId, { name: "Fixture card", currency: "ARS" });
    await db.bucketPeriod.create({ data: { bucketId: paymentBucket.id, periodStart: new Date("2026-01-01"), sourceCurrency: "USD", allocated: "400", indicativeRate: "1500" } });
    await allocateExchange(db, userId, { ...command(), selections: [{ bucketFromId: paymentBucket.id, bucketToId: paymentBucket.id, amountFrom: "400" }] });
    expect((await accountBalanceFor(db, account.id)).toString()).toBe("0");
    expect((await bucketSlicesFor(db, paymentBucket.id, userId)).firm.toString()).toBe("640000");
    expect(await balances()).toEqual(["500", "800000"]);
  });
  it("commits a new exchange and its explicit allocations atomically", async () => {
    const clientMutationId = randomUUID();
    const movement = await createMovement(db, userId, { type: "exchange", accountFromId: usd, accountToId: ars, amountFrom: "100", amountTo: "159000", clientMutationId, allocationSelections: [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom: "100" }] });
    await createMovement(db, userId, { type: "exchange", accountFromId: usd, accountToId: ars, amountFrom: "100", amountTo: "159000", clientMutationId, allocationSelections: [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom: "100" }] });
    expect(await db.fxAllocation.count({ where: { exchangeId: movement.id } })).toBe(1);
    await expect(createMovement(db, userId, { type: "exchange", accountFromId: usd, accountToId: ars, amountFrom: "100", amountTo: "159000", clientMutationId, allocationSelections: [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom: "50" }] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await balances()).toEqual(["400", "959000"]);
    await expect(createMovement(db, userId, { type: "exchange", accountFromId: usd, accountToId: ars, amountFrom: "100", amountTo: "159000", clientMutationId: randomUUID(), allocationSelections: [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom: "9999" }] })).rejects.toThrow();
    expect(await balances()).toEqual(["400", "959000"]);
  });
});
