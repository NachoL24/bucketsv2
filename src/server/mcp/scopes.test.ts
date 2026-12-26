import { describe, expect, it } from "vitest";
import { assertToolScope, InsufficientMcpScopeError, READ_ONLY_TOOLS, requiredToolScope } from "./scopes";
import { handleToolCall, toolDefinitions } from "./tools";
import type { PrismaClient } from "@prisma/client";

describe("MCP OAuth scope boundary", () => {
  it("explicitly classifies the declared read tools and denies every write before DB access", async () => {
    const reads = toolDefinitions.filter((tool) => requiredToolScope(tool.name) === "buckets:read");
    expect(reads.map((tool) => tool.name).sort()).toEqual([...READ_ONLY_TOOLS].sort());
    expect(reads).toHaveLength(35);
    expect(requiredToolScope("preview_budget_reimbursements")).toBe("buckets:read");
    expect(requiredToolScope("preview_contact_budget_offset")).toBe("buckets:read");
    expect(requiredToolScope("preview_noncash_reconciliation")).toBe("buckets:read");
    expect(requiredToolScope("confirm_noncash_reconciliation")).toBe("buckets:write");
    expect(requiredToolScope("list_contact_budget_offsets")).toBe("buckets:read");
    expect(requiredToolScope("confirm_contact_budget_offset")).toBe("buckets:write");
    expect(requiredToolScope("cancel_contact_budget_offset")).toBe("buckets:write");
    expect(requiredToolScope("find_receipt_contact")).toBe("buckets:read");
    expect(requiredToolScope("preview_contact_receipt")).toBe("buckets:read");
    expect(requiredToolScope("confirm_contact_receipt")).toBe("buckets:write");
    expect(requiredToolScope("preview_contact_payment")).toBe("buckets:read");
    expect(requiredToolScope("confirm_contact_payment")).toBe("buckets:write");
    expect(requiredToolScope("preview_budget_close")).toBe("buckets:read");
    expect(requiredToolScope("get_budget_close_cutoff")).toBe("buckets:read");
    expect(requiredToolScope("get_budget_close_draft")).toBe("buckets:read");
    expect(requiredToolScope("preview_budget_reset_now")).toBe("buckets:read");
    expect(requiredToolScope("confirm_budget_reset_now")).toBe("buckets:write");
    expect(requiredToolScope("save_budget_close_draft")).toBe("buckets:write");
    const writes = toolDefinitions.filter((tool) => requiredToolScope(tool.name) === "buckets:write");
    expect(requiredToolScope("confirm_budget_month_close")).toBe("buckets:write");
    expect(requiredToolScope("cancel_recovery")).toBe("buckets:write");
    expect(writes).toHaveLength(52);
    const db = new Proxy({}, { get() { throw new Error("DB must not be accessed"); } }) as PrismaClient;
    for (const tool of writes) {
      await expect(handleToolCall(db, "user", tool.name, {}, ["buckets:read"]))
        .rejects.toBeInstanceOf(InsufficientMcpScopeError);
    }
  });
  it("denies unknown tools and empty grants, while preserving API-key/stdio callers", () => {
    expect(() => assertToolScope("future_tool", ["buckets:read"])).toThrow(InsufficientMcpScopeError);
    expect(() => assertToolScope("get_overview", [])).toThrow(InsufficientMcpScopeError);
    expect(() => assertToolScope("delete_movement")).not.toThrow();
    expect(() => assertToolScope("delete_movement", ["buckets:write"])).not.toThrow();
    expect(() => assertToolScope("get_overview", ["buckets:write"])).toThrow();
  });
  it("uses only existing read/write scopes for payment correction and never upgrades a grant", async () => {
    expect(requiredToolScope("get_payment_correction_options")).toBe("buckets:read");
    expect(requiredToolScope("preview_payment_correction")).toBe("buckets:read");
    expect(requiredToolScope("correct_payment_method")).toBe("buckets:write");
    const db = new Proxy({}, { get() { throw new Error("DB must not be accessed"); } }) as PrismaClient;
    for (const name of ["get_payment_correction_options", "preview_payment_correction", "correct_payment_method"]) {
      await expect(handleToolCall(db, "user", name, {}, [])).rejects.toBeInstanceOf(InsufficientMcpScopeError);
    }
    await expect(handleToolCall(db, "user", "correct_payment_method", {}, ["buckets:read"]))
      .rejects.toBeInstanceOf(InsufficientMcpScopeError);
  });
});
