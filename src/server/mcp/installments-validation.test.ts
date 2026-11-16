import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { handleToolCall, toolDefinitions } from "./tools";
import { InsufficientMcpScopeError, requiredToolScope } from "./scopes";
import { installmentToolDefinitions } from "./installments";

const noDb = new Proxy({}, { get() { throw new Error("DB must not be accessed"); } }) as PrismaClient;
const create = {
  cardId: randomUUID(), bucketId: randomUUID(), description: "Test purchase",
  total: "480000", count: 3, firstDueDate: "2026-11-30",
};

describe("MCP installment boundary", () => {
  it("exposes the seven tools exactly once with read/write scopes and explicit schemas", () => {
    for (const tool of installmentToolDefinitions) {
      expect(toolDefinitions.filter((candidate) => candidate.name === tool.name)).toEqual([tool]);
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(requiredToolScope(tool.name)).toBe(tool.name === "list_installment_series" ? "buckets:read" : "buckets:write");
    }
    expect(installmentToolDefinitions).toHaveLength(7);
    expect(installmentToolDefinitions.find((tool) => tool.name === "accelerate_installment_series")?.inputSchema.required).toContain("dueDate");
    expect(installmentToolDefinitions.find((tool) => tool.name === "cancel_installment_series")?.inputSchema.properties).not.toHaveProperty("dueDate");
  });

  it.each(installmentToolDefinitions)("denies empty OAuth grants for $name before DB access", async ({ name }) => {
    await expect(handleToolCall(noDb, "owner", name, {}, [])).rejects.toBeInstanceOf(InsufficientMcpScopeError);
  });

  it.each([
    { total: "0" }, { total: "-1" }, { total: "NaN" }, { total: "Infinity" },
    { total: 480000 }, { total: "1.00001" }, { total: "100000000000000" },
    { count: 0 }, { count: 121 }, { count: 1.5 }, { firstNumber: 4 }, { firstNumber: 0 },
    { firstDueDate: "2026-02-30" }, { firstDueDate: undefined },
    { cardId: "not-a-uuid" }, { bucketId: "not-a-uuid" },
    { description: "   " }, { description: "x".repeat(501) }, { userId: randomUUID() },
  ])("rejects invalid create input before DB access: %j", async (patch) => {
    await expect(handleToolCall(noDb, "owner", "create_installment_series", { ...create, ...patch }, ["buckets:write"]))
      .rejects.toBeInstanceOf(ZodError);
  });

  it.each([
    ["list_installment_series", { userId: randomUUID() }],
    ["confirm_installment", { id: "not-a-uuid" }],
    ["confirm_installment", { id: randomUUID(), rate: "0" }],
    ["confirm_installment", { id: randomUUID(), existingMovementId: "not-a-uuid" }],
    ["confirm_installment", { id: randomUUID(), occurredAt: "2026-11-01" }],
    ["change_installment_date", { id: randomUUID(), dueDate: "2026-02-30", reason: "Correction" }],
    ["change_installment_date", { id: randomUUID(), dueDate: "2026-11-01", reason: " " }],
    ["accelerate_installment_series", { id: randomUUID(), reason: "Must not cancel" }],
    ["accelerate_installment_series", { id: randomUUID(), dueDate: null, reason: "Must not cancel" }],
    ["cancel_installment_series", { id: randomUUID(), reason: " " }],
    ["cancel_installment_series", { id: randomUUID(), dueDate: "2026-11-01", reason: "Must not accelerate" }],
  ] as const)("validates %s before DB access", async (name, args) => {
    await expect(handleToolCall(noDb, "owner", name, args, ["buckets:read", "buckets:write"]))
      .rejects.toBeInstanceOf(ZodError);
  });
});
