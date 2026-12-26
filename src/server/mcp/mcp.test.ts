import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createApiKey, validateApiKey } from "@/server/auth/api-keys";
import { handleToolCall, toolDefinitions } from "./tools";
import { POST as handleDirectMcpPost } from "@/app/api/mcp/route";

describe("Buckets MCP Server & Tools", () => {
  let userId: string;
  let rawApiKey: string;

  beforeEach(async () => {
    await resetDb();

    const user = await db.user.create({
      data: {
        email: "mcp-test@buckets.app",
        passwordHash: "dummy",
        timezone: "America/Argentina/Buenos_Aires",
      },
    });
    userId = user.id;

    const { rawKey } = await createApiKey(db, userId, "Test Agent Key");
    rawApiKey = rawKey;
  });

  describe("API Key Authentication", () => {
    it("validates a freshly created API key", async () => {
      const auth = await validateApiKey(db, rawApiKey);
      expect(auth).not.toBeNull();
      expect(auth?.user.id).toBe(userId);
      expect(auth?.user.email).toBe("mcp-test@buckets.app");
    });

    it("rejects an invalid API key", async () => {
      const auth = await validateApiKey(db, "bkt_live_invalidkey12345678901234567890");
      expect(auth).toBeNull();
    });

    it("rejects an expired API key", async () => {
      const expiredDate = new Date(Date.now() - 10000);
      const { rawKey } = await createApiKey(db, userId, "Expired Key", expiredDate);
      const auth = await validateApiKey(db, rawKey);
      expect(auth).toBeNull();
    });
  });

  describe("MCP Tools Suite via Dispatcher", () => {
    it("lists all available tool definitions", () => {
      expect(toolDefinitions.length).toBeGreaterThanOrEqual(15);
      const toolNames = toolDefinitions.map((t) => t.name);
      expect(toolNames).toContain("get_overview");
      expect(toolNames).toContain("create_account");
      expect(toolNames).toContain("create_bucket");
      expect(toolNames).toContain("fund_bucket");
      expect(toolNames).toContain("create_movement");
      expect(toolNames).toContain("list_movements");
      expect(toolNames).toContain("list_recoveries");
      expect(toolNames).toContain("settle_recovery");
      expect(toolNames).toContain("cancel_recovery");
      expect(toolNames).toContain("confirm_reminder");
      expect(toolNames).toContain("release_payment_foreign_slice");
    });

    it.each([
      { name: "unfunded spending", firmFunding: "0", usdFunding: "0", firm: "0", available: "0" },
      { name: "partially funded spending with a foreign reserve", firmFunding: "20", usdFunding: "1", firm: "20", available: "120" },
    ])("keeps card detail consistent with overview for $name", async ({ firmFunding, usdFunding, firm, available }) => {
      await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "100" } });
      const { account: card, paymentBucket } = await handleToolCall(db, userId, "create_credit_card", {
        name: "Test card", currency: "ARS",
      });
      const category = await handleToolCall(db, userId, "create_bucket", { name: "Test category", currency: "ARS" });
      if (firmFunding !== "0") {
        await handleToolCall(db, userId, "fund_bucket", { bucketId: category.id, amount: firmFunding });
      }
      if (usdFunding !== "0") {
        await handleToolCall(db, userId, "fund_bucket", {
          bucketId: category.id, amount: usdFunding, sourceCurrency: "USD", indicativeRate: "100",
        });
      }
      const movement = await handleToolCall(db, userId, "create_movement", {
        type: "credit_expense", accountToId: card.id, bucketId: category.id, amountTo: "150",
      });
      expect(movement.bucketCoveredDelta.toString()).toBe(firm === "0" ? "0" : "-20");
      const detail = await handleToolCall(db, userId, "get_bucket_detail", { id: paymentBucket.id });
      const overview = await handleToolCall(db, userId, "get_overview");
      expect(detail).toMatchObject({ firm, available, debt: "150" });
      expect(overview.buckets.find((bucket: { id: string }) => bucket.id === paymentBucket.id))
        .toMatchObject({ firm: detail.firm, available: detail.available });
      expect(detail.slices).toEqual(usdFunding === "0" ? [] : [{ currency: "USD", amount: "1" }]);
    });

    it("creates account, creates bucket, funds bucket, and creates movement", async () => {
      // 1. Create account
      const account = await handleToolCall(db, userId, "create_account", {
        name: "Galicia ARS",
        type: "bank",
        currency: "ARS",
        initialBalance: "100000",
      });
      expect(account.id).toBeDefined();
      expect(account.name).toBe("Galicia ARS");

      // 2. Create bucket
      const bucket = await handleToolCall(db, userId, "create_bucket", {
        name: "Supermercado",
        currency: "ARS",
        monthlyTarget: "40000",
      });
      expect(bucket.id).toBeDefined();
      expect(bucket.name).toBe("Supermercado");

      // 3. Fund bucket
      const fundResult = await handleToolCall(db, userId, "fund_bucket", {
        bucketId: bucket.id,
        amount: "30000",
      });
      expect(fundResult.success).toBe(true);

      // 4. Create movement (expense)
      const movement = await handleToolCall(db, userId, "create_movement", {
        type: "expense",
        accountFromId: account.id,
        bucketId: bucket.id,
        amountFrom: "12000",
        description: "Coto compras semanales",
      });
      expect(movement.id).toBeDefined();

      // 5. Get overview
      const overview = await handleToolCall(db, userId, "get_overview");
      expect(overview.accounts).toHaveLength(1);
      expect(overview.accounts[0].balance).toBe("88000"); // 100000 - 12000
      expect(overview.buckets).toHaveLength(1);
      expect(overview.buckets[0].available).toBe("18000"); // 30000 - 12000
    });

    it("handles account & bucket updates, details, withdrawals and archiving", async () => {
      const account = await handleToolCall(db, userId, "create_account", {
        name: "Santander Rio",
        type: "bank",
        currency: "ARS",
        initialBalance: "50000",
      });

      // Update account name
      const updatedAccount = await handleToolCall(db, userId, "update_account", {
        id: account.id,
        name: "Santander Principal",
      });
      expect(updatedAccount.name).toBe("Santander Principal");

      // Set account balance (reconcile)
      const reconcile = await handleToolCall(db, userId, "set_account_balance", {
        id: account.id,
        targetBalance: "60000",
      });
      expect(reconcile.success).toBe(true);
      expect(reconcile.delta).toBe("10000");

      // Get account detail
      const accDetail = await handleToolCall(db, userId, "get_account_detail", { id: account.id });
      expect(accDetail.balance).toBe("60000");
      expect(accDetail.movements.length).toBeGreaterThanOrEqual(2);

      // Create & update bucket
      const bucket = await handleToolCall(db, userId, "create_bucket", {
        name: "Vacaciones",
        currency: "ARS",
      });
      await handleToolCall(db, userId, "update_bucket", {
        id: bucket.id,
        name: "Vacaciones 2027",
        monthlyTarget: "50000",
      });

      // Fund & withdraw
      await handleToolCall(db, userId, "fund_bucket", {
        bucketId: bucket.id,
        amount: "25000",
      });
      const withdrawRes = await handleToolCall(db, userId, "withdraw_bucket_funds", {
        bucketId: bucket.id,
        amount: "5000",
      });
      expect(withdrawRes.success).toBe(true);
      expect(withdrawRes.remainingAvailable).toBe("20000");

      // Bucket detail
      const bDetail = await handleToolCall(db, userId, "get_bucket_detail", { id: bucket.id });
      expect(bDetail.name).toBe("Vacaciones 2027");
      expect(bDetail.available).toBe("20000");

      // Archive bucket & account
      const archB = await handleToolCall(db, userId, "archive_bucket", { id: bucket.id });
      expect(archB.success).toBe(true);
      const archA = await handleToolCall(db, userId, "archive_account", { id: account.id });
      expect(archA.success).toBe(true);
    });
    it("lista y liquida una recuperación de gasto compartido", async () => {
      const account = await handleToolCall(db, userId, "create_account", { name: "Galicia", type: "bank", currency: "ARS" });
      const bucket = await handleToolCall(db, userId, "create_bucket", { name: "Comida", currency: "ARS" });
      await handleToolCall(db, userId, "create_movement", {
        type: "expense", accountFromId: account.id, bucketId: bucket.id,
        amountFrom: "30000", bucketAmount: "12000", sharedWith: "Juan",
      });
      const pending = await handleToolCall(db, userId, "list_recoveries", {});
      expect(pending).toHaveLength(1);
      const result = await handleToolCall(db, userId, "settle_recovery", {
        clientMutationId: randomUUID(), recoveryId: pending[0].id, amount: "18000", accountToId: account.id,
      });
      expect(result.remaining).toBe("0");
      expect(await handleToolCall(db, userId, "list_recoveries", {})).toHaveLength(0);
    });

  });

  describe("Direct HTTP JSON-RPC Endpoint (/api/mcp)", () => {
    it("returns 401 on unauthorized request", async () => {
      const request = new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });

      const response = await handleDirectMcpPost(request);
      expect(response.status).toBe(401);
    });

    it("handles tools/list with valid Authorization header", async () => {
      const request = new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${rawApiKey}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });

      const response = await handleDirectMcpPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.result.tools.length).toBeGreaterThanOrEqual(15);
    });

    it("corrects a shared card expense via audited recovery cancellation without duplicating the charge", async () => {
      await db.user.update({ where: { id: userId }, data: { fxRateUsdArs: "100" } });
      const invoke = async (name: string, args: Record<string, unknown>) => {
        const response = await handleDirectMcpPost(new Request("http://localhost/api/mcp", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${rawApiKey}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        }));
        expect(response.status).toBe(200);
        return (await response.json()).result;
      };
      const call = (name: string, args: Record<string, unknown>) => handleToolCall(db, userId, name, args);
      const { account: card, paymentBucket } = await call("create_credit_card", { name: "Test card", currency: "ARS" });
      const category = await call("create_bucket", { name: "Test travel", currency: "ARS" });
      await call("fund_bucket", { bucketId: category.id, amount: "10", sourceCurrency: "USD", indicativeRate: "100" });
      const movement = await call("create_movement", {
        type: "credit_expense", accountToId: card.id, bucketId: category.id,
        amountTo: "600", bucketAmount: "300", sharedWith: "Test contact", rate: "100",
      });
      const pending = await call("list_recoveries", {});
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ movementId: movement.id, amount: "300", currency: "ARS" });
      const original = await db.movement.findUniqueOrThrow({ where: { id: movement.id } });
      const before = await call("get_overview", {});
      await expect(call("delete_movement", { movementId: movement.id })).rejects.toMatchObject({
        code: "BAD_REQUEST", message: expect.stringContaining("cancelá el recupero pendiente"),
      });
      expect(await call("get_overview", {})).toEqual(before);
      const input = { recoveryId: pending[0].id, amount: "300", reason: "The owner paid the full expense", clientMutationId: randomUUID() };
      const rejected = await invoke("cancel_recovery", { ...input, amount: "301" });
      expect(rejected.isError).toBe(true);
      expect(await call("list_recoveries", {})).toEqual(pending);
      const applied = await invoke("cancel_recovery", input);
      expect(applied.isError).not.toBe(true);
      expect(JSON.parse(applied.content[0].text)).toMatchObject({ cancelledAmount: "300", remaining: "0", status: "cancelled" });
      expect(await invoke("cancel_recovery", input)).toEqual(applied);
      expect(await call("list_recoveries", {})).toEqual([]);
      expect(await call("list_recoveries", { status: "cancelled" })).toMatchObject([{ id: pending[0].id, amount: "300" }]);
      const after = await call("get_overview", {});
      expect(after.accounts).toEqual(before.accounts);
      expect(await call("get_bucket_detail", { id: category.id })).toMatchObject({ available: "400", slices: [{ currency: "USD", amount: "4" }] });
      expect(await call("get_bucket_detail", { id: paymentBucket.id })).toMatchObject({ debt: "600", available: "600", slices: [{ currency: "USD", amount: "6" }] });
      expect(await db.movement.findUniqueOrThrow({ where: { id: movement.id } })).toEqual(original);
      expect(await db.movement.count({ where: { userId, type: "credit_expense" } })).toBe(1);
      expect(await db.movement.count({ where: { userId, source: "recovery_cancellation" } })).toBe(1);
      expect(await db.movement.count({ where: { userId, type: "income" } })).toBe(0);
      const ledger = await db.contactLedgerEntry.findMany({ where: { userId }, orderBy: { sequence: "asc" } });
      expect(ledger.map(e => e.amount.toString())).toEqual(["300", "-300"]);
    });

    it("handles tools/call for get_overview with valid Authorization header", async () => {
      const request = new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${rawApiKey}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "tools/call",
          params: { name: "get_overview", arguments: {} },
          id: 2,
        }),
      });

      const response = await handleDirectMcpPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.result.content).toBeDefined();
      const parsedContent = JSON.parse(json.result.content[0].text);
      expect(parsedContent.accounts).toBeDefined();
      expect(parsedContent.buckets).toBeDefined();
    });
  });
});
