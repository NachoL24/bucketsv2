import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleToolCall, toolDefinitions } from "./tools";
import { allocateExchange, previewExchangeAllocation } from "../services/fx-allocation";

vi.mock("../services/fx-allocation", { spy: true });

const userId = randomUUID(), exchangeId = randomUUID(), bucketId = randomUUID();
const selections = [{ bucketFromId: bucketId, bucketToId: bucketId, amountFrom: "50" }];
const snapshot = {
  budgetMonth: "2026-12", currentMonth: "2026-12", exchangeMonth: "2026-11", monthImpact: [],
  exchange: { id: exchangeId, currencyFrom: "USD", currencyTo: "ARS", amountFrom: "100", amountTo: "160000", usedFrom: "0", usedTo: "0" },
  buckets: [{ id: bucketId, name: "Housing", currency: "ARS", firm: "0", reserves: { USD: "60" }, isPaymentBucket: false }],
  receipts: [],
  toAssign: [{ currency: "USD", amount: "-50" }, { currency: "ARS", amount: "160000" }],
  after: [{ currency: "USD", amount: "0" }, { currency: "ARS", amount: "80000" }],
  proposedAssignedFrom: "50",
  plan: { rows: [{ ...selections[0], amountTo: "80000", reserve: true }], selectedFrom: "50", selectedTo: "80000", remainingFrom: "50" },
} as Awaited<ReturnType<typeof previewExchangeAllocation>>;

const lookup = vi.fn();
const tx = { $queryRaw: vi.fn(), fxAllocation: { findUnique: lookup } };
const db = { $transaction: vi.fn(async (callback: (conn: typeof tx) => unknown) => callback(tx)) } as unknown as PrismaClient;
const preview = (input = { exchangeId, selections }) => handleToolCall(db, userId, "preview_exchange_allocation", input, ["buckets:read"]);
const apply = async () => ({ exchangeId, selections, clientMutationId: randomUUID(), previewToken: (await preview()).previewToken });

beforeEach(() => {
  vi.clearAllMocks();
  lookup.mockResolvedValue(null);
  vi.mocked(previewExchangeAllocation).mockResolvedValue(snapshot);
  vi.mocked(allocateExchange).mockResolvedValue({ id: "receipt", reversed: false });
});

describe("MCP budget-only exchange allocation", () => {
  it("advertises read and reviewed write and returns a preview without a mutation", async () => {
    expect(toolDefinitions.map(tool => tool.name)).toEqual(expect.arrayContaining(["preview_exchange_allocation", "apply_exchange_allocation"]));
    const result = await preview();
    expect(result).toMatchObject({ plan: { selectedFrom: "50", selectedTo: "80000" }, previewToken: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect((await preview()).previewToken).toBe(result.previewToken);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(allocateExchange).not.toHaveBeenCalled();
  });

  it("requires write permission, a real preview token, explicit allocations, and UUIDs", async () => {
    const input = await apply();
    const call = (args: Record<string, unknown>, scopes = ["buckets:write"]) => handleToolCall(db, userId, "apply_exchange_allocation", args, scopes);
    await expect(call(input, ["buckets:read"])).rejects.toThrow("buckets:write");
    await expect(call({ ...input, clientMutationId: "invalid" })).rejects.toThrow();
    await expect(call({ ...input, selections: [] })).rejects.toThrow();
    await expect(call({ ...input, userId: randomUUID() })).rejects.toThrow();
    await expect(call({ ...input, previewToken: "0".repeat(64) })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(allocateExchange).not.toHaveBeenCalled();
  });

  it("rejects a stale preview when available funds change", async () => {
    const input = await apply();
    vi.mocked(previewExchangeAllocation).mockResolvedValue({ ...snapshot, toAssign: [{ currency: "USD", amount: "-49" }] as typeof snapshot.toAssign });
    await expect(handleToolCall(db, userId, "apply_exchange_allocation", input, ["buckets:write"])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(allocateExchange).not.toHaveBeenCalled();
  });

  it("rejects changing the reviewed month even when the allocations match", async () => {
    const input = await apply();
    vi.mocked(previewExchangeAllocation).mockResolvedValue({ ...snapshot, budgetMonth: "2026-11" });
    await expect(handleToolCall(db, userId, "apply_exchange_allocation", { ...input, budgetMonth: "2026-11" }, ["buckets:write"])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(allocateExchange).not.toHaveBeenCalled();
  });

  it("calls only the existing budget allocation service under the user lock; retries preserve the key", async () => {
    const input = await apply();
    const call = () => handleToolCall(db, userId, "apply_exchange_allocation", input, ["buckets:write"]);
    expect(await call()).toEqual({ id: "receipt", reversed: false });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(allocateExchange).toHaveBeenLastCalledWith(tx, userId, { exchangeId, selections, requestId: input.clientMutationId });
    lookup.mockResolvedValue({ id: "receipt" });
    vi.mocked(previewExchangeAllocation).mockRejectedValue(new Error("already used"));
    expect(await call()).toEqual({ id: "receipt", reversed: false });
    expect(allocateExchange).toHaveBeenLastCalledWith(tx, userId, { exchangeId, selections, requestId: input.clientMutationId });
  });
});
