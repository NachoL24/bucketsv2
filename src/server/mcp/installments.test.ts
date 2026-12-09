import { createHash, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createApiKey } from "@/server/auth/api-keys";
import { createAuthorizationCode, exchangeAuthorizationCode, validateAuthorizationRequest } from "@/server/oauth";
import { getOverview } from "@/server/services/overview";
import { createCreditCard } from "@/server/services/credit-cards";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import type { listSeries } from "@/server/features/installments";
import { GET, POST } from "@/app/api/mcp/route";
import { handleToolCall } from "./tools";
import { createMcpServer } from "./server";
import { installmentToolDefinitions } from "./installments";

let userId: string, otherId: string, cardId: string, bucketId: string, paymentBucketId: string;
const scopes = ["buckets:read", "buckets:write"];
const call = (name: string, args: Record<string, unknown> = {}, owner = userId) => handleToolCall(db, owner, name, args, scopes);
const list = (owner = userId): ReturnType<typeof listSeries> => handleToolCall(db, owner, "list_installment_series", {}, ["buckets:read"]);
const plan = (patch: Record<string, unknown> = {}) => call("create_installment_series", {
  cardId, bucketId, description: "Synthetic purchase", total: "480000", count: 3,
  firstDueDate: "2026-01-31", ...patch,
});

beforeEach(async () => {
  await resetDb();
  userId = (await db.user.create({ data: { email: "mcp-installments@example.test", passwordHash: "x" } })).id;
  otherId = (await db.user.create({ data: { email: "other-mcp-installments@example.test", passwordHash: "x" } })).id;
  const card = await createCreditCard(db, userId, { name: "Synthetic Visa", currency: "ARS" });
  cardId = card.account.id;
  paymentBucketId = card.paymentBucket.id;
  bucketId = (await db.bucket.create({ data: { userId, name: "Purchases", currency: "ARS" } })).id;
});

describe("MCP installment integration", () => {
  it("locks a native purchase reserve, moves it once upon posting, and releases only unposted funding", async () => {
    await db.user.update({ where: { id: userId }, data: { timezone: "UTC" } });
    const bank = await db.account.create({ data: { userId, name: "Bank", type: "bank", currency: "ARS" } });
    await call("create_movement", { type: "income", accountToId: bank.id, amountTo: "1000" });
    const reserve = { clientMutationId: randomUUID() };
    const [created, retry] = await Promise.all([plan({ total: "300", reserve }), plan({ total: "300", reserve })]);
    expect(retry).toEqual(created);
    await expect(plan({ total: "301", reserve })).rejects.toThrow("otra reserva");
    await expect(plan({ total: "701", reserve: { clientMutationId: randomUUID() } })).rejects.toThrow("sin asignar");
    const toAssign = async () => (await getOverview(db, userId)).toAssign.find(row => row.currency === "ARS")?.amount;
    const spendable = async () => (await call("get_spendable_budget", { protectedAccountIds: [], protectedBuckets: [] })).toAssignArs;
    const { series: [series] } = await list();
    expect(series.reservation).toEqual({ currency: "ARS", remaining: "300", uncoveredInPurchaseCurrency: "0" });
    expect(series.items.map(row => row.reservedAmount)).toEqual(["100", "100", "100"]);
    expect(await toAssign()).toBe("700");
    expect(await spendable()).toBe("700");
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("0");
    const asOf = new Date();
    const month = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const close = await call("preview_budget_month_close_candidate", { month, protectedAccountIds: [], protectedBuckets: [] });
    expect(close.snapshot.currentBudget.toAssignAfter).toBe("700");
    expect((await list()).series[0].reservation?.remaining).toBe("300");

    await expect(call("confirm_installment", { id: series.items[0].id,
      occurredAt: new Date(Date.now() + 86400000).toISOString() })).rejects.toThrow("fecha futura");
    const [post, repeated] = await Promise.all([call("confirm_installment", { id: series.items[0].id }),
      call("confirm_installment", { id: series.items[0].id })]);
    expect(repeated).toEqual(post);
    expect(await toAssign()).toBe("700");
    expect(await spendable()).toBe("700");
    expect((await bucketSlicesFor(db, bucketId)).firm.toString()).toBe("0");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("100");
    expect((await list()).series[0].reservation?.remaining).toBe("200");
    await call("cancel_installment_series", { id: series.id, reason: "Cancel unposted only" });
    expect(await toAssign()).toBe("900");
    expect(await spendable()).toBe("900");
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("100");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("100");
    expect((await list()).series[0].reservation?.remaining).toBe("0");
    expect(await db.movement.count()).toBe(2);
  });

  it.each([
    { funded: "100", categoryLeft: "50", paymentCovered: "100" },
    { funded: "20", categoryLeft: "-30", paymentCovered: "70" },
  ])("adds only the real category coverage with a partial reserve ($funded funded)", async ({ funded, categoryLeft, paymentCovered }) => {
    const bank = await db.account.create({ data: { userId, name: "Bank", type: "bank", currency: "ARS" } });
    await call("create_movement", { type: "income", accountToId: bank.id, amountTo: "1000" });
    await call("fund_bucket", { bucketId, amount: funded });
    await plan({ total: "300", reserve: { clientMutationId: randomUUID(), amount: "150" } });
    const { series: [series] } = await list();
    const toAssign = async () => (await getOverview(db, userId)).toAssign.find(row => row.currency === "ARS")?.amount;
    const before = await toAssign();

    await call("confirm_installment", { id: series.items[0].id });

    expect((await accountBalanceFor(db, cardId)).toString()).toBe("100");
    expect((await bucketSlicesFor(db, bucketId)).firm.toString()).toBe(categoryLeft);
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe(paymentCovered);
    expect((await list()).series[0].reservation?.remaining).toBe("100");
    expect(await toAssign()).toBe(before);
  });

  it("keeps a partial USD reserve native and covers only that part on the ARS card", async () => {
    await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "1000" } });
    const wallet = await db.account.create({ data: { userId, name: "USD wallet", type: "wallet", currency: "USD" } });
    await call("create_movement", { type: "income", accountToId: wallet.id, amountTo: "100" });
    await plan({ total: "30000", reserve: { clientMutationId: randomUUID(), sourceCurrency: "USD", amount: "15" } });
    const { series: [series] } = await list();
    expect(series.reservation).toEqual({ currency: "USD", remaining: "15", uncoveredInPurchaseCurrency: "15000" });
    await call("confirm_installment", { id: series.items[0].id });
    const card = await bucketSlicesFor(db, paymentBucketId);
    const category = await bucketSlicesFor(db, bucketId);
    expect(card.reserves.USD?.toString()).toBe("5");
    expect(card.firm.toString()).toBe("0");
    expect(category.firm.toString()).toBe("-5000");
    expect((await getOverview(db, userId)).toAssign.find(row => row.currency === "USD")?.amount).toBe("85");
    expect((await list()).series[0].reservation).toEqual({ currency: "USD", remaining: "10", uncoveredInPurchaseCurrency: "10000" });
  });

  it("projects month-end dates without financial effects, then confirms once under concurrent retries", async () => {
    await call("fund_bucket", { bucketId, amount: "480000" });
    const created = await plan();
    const { series: [series], projection } = await list();
    expect(series).toMatchObject({ id: created.id, total: "480000", remaining: "480000", firstNumber: 1 });
    expect(series.items.map((item) => item.dueDate)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(projection).toEqual(["2026-01", "2026-02", "2026-03"].map((month) => ({ month, currency: "ARS", total: "160000" })));
    expect(await db.movement.count()).toBe(0);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("0");
    expect((await bucketSlicesFor(db, bucketId)).firm.toString()).toBe("480000");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("0");
    const args = { id: series.items[0].id, occurredAt: "2026-01-31T12:00:00Z" };
    const results = await Promise.all([call("confirm_installment", args), call("confirm_installment", args)]);
    expect(results[0]).toEqual(results[1]);
    expect(await db.movement.count()).toBe(1);
    const movement = await db.movement.findUniqueOrThrow({ where: { id: results[0].movementId } });
    expect(movement.occurredAt.toISOString()).toBe(new Date(args.occurredAt).toISOString());
    expect(movement.description).toContain("cuota 1/3");
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("160000");
    expect((await bucketSlicesFor(db, bucketId)).firm.toString()).toBe("320000");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("160000");
    expect((await list()).series[0].remaining).toBe("320000");
    expect(await db.installmentEvent.count({ where: { kind: "confirmed" } })).toBe(1);
  });

  it("preserves exact rounding and starts at the selected installment without inferring historical debt", async () => {
    await plan({ total: "100", firstNumber: 2 });
    const { series: [series], projection } = await list();
    expect(series.items.map((item) => [item.number, item.amount, item.dueDate])).toEqual([
      [2, "33.3333", "2026-01-31"], [3, "33.3334", "2026-02-28"],
    ]);
    expect(series.remaining).toBe("66.6667");
    expect(projection).toHaveLength(2);
    expect(await db.movement.count()).toBe(0);
  });

  it("links only matching expenses once and rejects a full-purchase charge without changing debt", async () => {
    const full = await call("create_movement", { type: "credit_expense", accountToId: cardId, bucketId, amountTo: "480000" });
    await plan();
    const { series: [series] } = await list();
    await expect(call("confirm_installment", { id: series.items[0].id, existingMovementId: full.id })).rejects.toThrow("no coincide");
    expect((await list()).series[0].items[0].status).toBe("planned");
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("480000");
    const matching = await call("create_movement", { type: "credit_expense", accountToId: cardId, bucketId, amountTo: "160000" });
    const args = { id: series.items[0].id, existingMovementId: matching.id };
    expect(await call("confirm_installment", args)).toEqual({ movementId: matching.id });
    expect(await call("confirm_installment", args)).toEqual({ movementId: matching.id });
    await expect(call("confirm_installment", { id: series.items[1].id, existingMovementId: matching.id })).rejects.toThrow("otra cuota");
    expect(await db.movement.count()).toBe(2);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("640000");
    expect((await list()).series[0].events.at(-1)?.detail).toMatchObject({ linked: true, movementId: matching.id });
  });

  it("audits rescheduling, acceleration and cancellation while preserving confirmed charges and reserves", async () => {
    await call("fund_bucket", { bucketId, amount: "480000" });
    await plan();
    const { series: [series] } = await list();
    await call("confirm_installment", { id: series.items[0].id });
    await expect(call("change_installment_date", { id: series.items[0].id, dueDate: "2026-02-01", reason: "Correction" })).rejects.toThrow("proyectada");
    await call("change_installment_date", { id: series.items[1].id, dueDate: "2026-02-27", reason: "Correct due date" });
    expect((await list()).series[0].items[1].dueDate).toBe("2026-02-27");
    await expect(call("accelerate_installment_series", { id: series.id, reason: "Missing date" })).rejects.toThrow();
    expect((await list()).series[0].items[1].status).toBe("planned");
    await call("accelerate_installment_series", { id: series.id, dueDate: "2026-02-01", reason: "Advance remaining" });
    expect((await list()).projection).toEqual([{ month: "2026-02", currency: "ARS", total: "320000" }]);
    await call("cancel_installment_series", { id: series.id, reason: "Cancel remaining" });
    const result = await list();
    expect(result.projection).toEqual([]);
    expect(result.series[0].items.map((item) => item.status)).toEqual(["confirmed", "cancelled", "cancelled"]);
    expect(result.series[0].events.map((event) => event.kind)).toEqual(["created", "confirmed", "date_changed", "accelerated", "cancelled"]);
    expect(result.series[0].events.at(-1)?.detail).toMatchObject({ reason: "Cancel remaining" });
    await expect(call("confirm_installment", { id: series.items[1].id })).rejects.toThrow("cancelada");
    expect(await db.movement.count()).toBe(1);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("160000");
    expect((await bucketSlicesFor(db, paymentBucketId)).firm.toString()).toBe("160000");
  });

  it("scopes all series and installment operations to the authenticated owner", async () => {
    await plan();
    const { series: [series] } = await list();
    expect(await list(otherId)).toEqual({ series: [], projection: [] });
    await expect(call("create_installment_series", { cardId, bucketId, description: "Foreign", total: "100", count: 1, firstDueDate: "2026-11-01" }, otherId)).rejects.toThrow("propias");
    for (const [name, args] of [
      ["confirm_installment", { id: series.items[0].id }],
      ["change_installment_date", { id: series.items[0].id, dueDate: "2026-11-01", reason: "Foreign" }],
      ["accelerate_installment_series", { id: series.id, dueDate: "2026-11-01", reason: "Foreign" }],
      ["cancel_installment_series", { id: series.id, reason: "Foreign" }],
    ] as const) await expect(call(name, args, otherId)).rejects.toThrow();
    const foreignAccount = await db.account.create({ data: { userId: otherId, name: "Other bank", currency: "ARS", type: "bank" } });
    const foreignMovement = await call("create_movement", { type: "income", accountToId: foreignAccount.id, amountTo: "160000" }, otherId);
    await expect(call("confirm_installment", { id: series.items[0].id, existingMovementId: foreignMovement.id })).rejects.toThrow("no coincide");
    expect((await list()).series[0]).toEqual(series);
    expect(await db.installmentSeries.count()).toBe(1);
    expect(await db.movement.count({ where: { userId } })).toBe(0);
  });

  it("rejects inactive/non-card accounts and payment buckets, and rolls back charges without an FX rate", async () => {
    const bank = await db.account.create({ data: { userId, name: "Bank", currency: "ARS", type: "bank" } });
    await expect(plan({ cardId: bank.id })).rejects.toThrow("propias");
    await expect(plan({ bucketId: paymentBucketId })).rejects.toThrow("propias");
    await db.bucket.update({ where: { id: bucketId }, data: { archivedAt: new Date() } });
    await expect(plan()).rejects.toThrow("propias");
    await db.bucket.update({ where: { id: bucketId }, data: { archivedAt: null } });
    await db.account.update({ where: { id: cardId }, data: { archivedAt: new Date() } });
    await expect(plan()).rejects.toThrow("propias");
    expect(await db.installmentSeries.count()).toBe(0);
    const usdCard = await createCreditCard(db, userId, { name: "USD Card", currency: "USD" });
    await plan({ cardId: usdCard.account.id, total: "30" });
    const { series: [series] } = await list();
    await expect(call("confirm_installment", { id: series.items[0].id })).rejects.toThrow("cotización");
    expect(await db.movement.count()).toBe(0);
    expect((await list()).series[0].items[0].status).toBe("planned");
    await call("confirm_installment", { id: series.items[0].id, rate: "1000" });
    expect((await accountBalanceFor(db, usdCard.account.id)).toString()).toBe("10");
  });

  it("exposes and invokes installment tools through the real HTTP endpoint using the official SDK", async () => {
    const { rawKey } = await createApiKey(db, userId, "Synthetic MCP test");
    const client = new Client({ name: "installments-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${rawKey}` } },
      fetch: async (input, init) => {
        const req = new Request(input, init);
        return req.method === "GET" ? GET(req) : POST(req);
      },
    });
    try {
      await client.connect(transport);
      const definition = (await client.listTools()).tools.find(tool => tool.name === "create_installment_series");
      expect(definition?.inputSchema.properties).toHaveProperty("reserve");
      const bank = await db.account.create({ data: { userId, name: "SDK cash", type: "bank", currency: "ARS" } });
      await call("create_movement", { type: "income", accountToId: bank.id, amountTo: "90" });
      const result = await client.callTool({ name: "create_installment_series", arguments: {
        cardId, bucketId, description: "SDK purchase", total: "90", count: 3, firstDueDate: "2026-11-01",
        reserve: { clientMutationId: randomUUID() },
      } });
      expect(result.isError).not.toBe(true);
      const listing = await client.callTool({ name: "list_installment_series", arguments: {} });
      expect(listing.content).toEqual([{ type: "text", text: JSON.stringify(await list(), null, 2) }]);
      const { series: [series] } = await list();
      expect(series.reservation?.remaining).toBe("90");
      const invalid = await client.callTool({ name: "accelerate_installment_series", arguments: { id: series.id, reason: "Missing date" } });
      expect(invalid.isError).toBe(true);
      expect((await list()).series[0].items.every((item) => item.status === "planned")).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("advertises and enforces installment scopes over HTTP with real OAuth grants", async () => {
    const issuer = "https://buckets.example";
    const callback = "https://client.example/callback";
    vi.stubEnv("OAUTH_MCP_ISSUER", issuer);
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "installments-test");
    vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", callback);
    const token = async (scope: string) => {
      const verifier = "v".repeat(43);
      const request = validateAuthorizationRequest(new URLSearchParams({
        response_type: "code", client_id: "installments-test", redirect_uri: callback,
        resource: `${issuer}/api/mcp`, code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256", scope,
      }));
      const { code } = await createAuthorizationCode(db, userId, request);
      return (await exchangeAuthorizationCode(db, new URLSearchParams({
        grant_type: "authorization_code", client_id: "installments-test", redirect_uri: callback,
        resource: `${issuer}/api/mcp`, code, code_verifier: verifier,
      }))).access_token;
    };
    const request = (accessToken: string, method: string, params?: unknown) => POST(new Request(`${issuer}/api/mcp`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    try {
      const read = await token("buckets:read");
      const catalog = await (await request(read, "tools/list")).json();
      for (const tool of installmentToolDefinitions) {
        const readOnly = tool.name === "list_installment_series";
        expect(catalog.result.tools).toContainEqual(expect.objectContaining({
          name: tool.name,
          annotations: expect.objectContaining({ readOnlyHint: readOnly }),
          securitySchemes: [{ type: "oauth2", scopes: [readOnly ? "buckets:read" : "buckets:write"] }],
        }));
        const response = await request(read, "tools/call", { name: tool.name, arguments: {} });
        expect(response.status).toBe(readOnly ? 200 : 403);
        if (!readOnly) expect(response.headers.get("www-authenticate")).toContain('scope="buckets:write"');
      }
      expect(await db.installmentSeries.count()).toBe(0);
      const write = await token("buckets:read buckets:write");
      const result = await (await request(write, "tools/call", { name: "create_installment_series", arguments: {
        cardId, bucketId, description: "OAuth purchase", total: "90", count: 3, firstDueDate: "2026-11-01",
      } })).json();
      expect(result.result.isError).not.toBe(true);
      expect((await list()).series[0].description).toBe("OAuth purchase");
      expect(await db.movement.count()).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("shares the installment catalog and dispatcher with the legacy SDK server", async () => {
    const server = createMcpServer(db, userId);
    const client = new Client({ name: "legacy-installments-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      expect((await client.listTools()).tools.map((tool) => tool.name)).toContain("confirm_installment");
      expect((await client.callTool({ name: "list_installment_series", arguments: {} })).content)
        .toEqual([{ type: "text", text: JSON.stringify({ series: [], projection: [] }, null, 2) }]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
