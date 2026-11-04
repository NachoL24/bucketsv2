import { describe, expect, it } from "vitest";
import { assertToolScope, InsufficientMcpScopeError, READ_ONLY_TOOLS, requiredToolScope } from "./scopes";
import { handleToolCall, toolDefinitions } from "./tools";
import type { PrismaClient } from "@prisma/client";

describe("MCP OAuth scope boundary", () => {
  it("explicitly classifies the declared read tools and denies every write before DB access", async () => {
    const reads = toolDefinitions.filter((tool) => requiredToolScope(tool.name) === "buckets:read");
    expect(reads.map((tool) => tool.name).sort()).toEqual([...READ_ONLY_TOOLS].sort());
    expect(reads).toHaveLength(11);
    const writes = toolDefinitions.filter((tool) => requiredToolScope(tool.name) === "buckets:write");
    expect(writes).toHaveLength(30);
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
});
