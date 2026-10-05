import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ api: vi.fn(), oauth: vi.fn(), call: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/auth/api-keys", () => ({ validateApiKey: mocks.api }));
vi.mock("@/server/oauth", () => ({
  getOAuthConfig: () => ({ issuer: "https://buckets.example", resource: "https://buckets.example/api/mcp" }),
  validateOAuthAccessToken: mocks.oauth,
}));
vi.mock("@/server/mcp/tools", async () => {
  const { assertToolScope } = await import("@/server/mcp/scopes");
  return {
    toolDefinitions: [{ name: "get_overview", inputSchema: { type: "object" } }, { name: "delete_movement", inputSchema: { type: "object" } }],
    handleToolCall: async (_db: unknown, _user: string, name: string, args: unknown, scopes?: string[]) => {
      assertToolScope(name, scopes);
      return mocks.call(name, args);
    },
  };
});
import { GET, POST } from "./route";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
function request(method: string, token?: string, params?: unknown, origin?: string) {
  return new Request("https://buckets.example/api/mcp", { method: "POST", headers: {
    "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}),
  }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.api.mockResolvedValue(null);
  mocks.oauth.mockResolvedValue(null);
  mocks.call.mockResolvedValue({ ok: true });
});
describe("MCP OAuth HTTP boundary", () => {
  it("challenges unauthenticated and invalid tokens with resource discovery", async () => {
    for (const token of [undefined, "bkt_oauth_at_invalid"]) {
      const res = await POST(request("tools/list", token));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource/api/mcp");
      expect(res.headers.get("www-authenticate")).toContain('scope="buckets:read"');
      expect(res.headers.get("www-authenticate")).not.toContain("insufficient_scope");
    }
  });
  it("enforces write scope at invocation and returns actionable 403", async () => {
    mocks.oauth.mockResolvedValue({ userId: "owner", scopes: ["buckets:read"] });
    const res = await POST(request("tools/call", "bkt_oauth_at_read", { name: "delete_movement", arguments: { id: "other" } }));
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toContain('scope="buckets:write"');
    expect((await res.json()).result._meta["mcp/www_authenticate"]).toHaveLength(1);
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it("allows permitted reads and advertises explicit per-tool permissions", async () => {
    mocks.oauth.mockResolvedValue({ userId: "owner", scopes: ["buckets:read"] });
    expect((await POST(request("tools/call", "bkt_oauth_at_read", { name: "get_overview" }))).status).toBe(200);
    const res = await POST(request("tools/list", "bkt_oauth_at_read"));
    const tools = (await res.json()).result.tools;
    expect(tools[0].securitySchemes[0].scopes).toEqual(["buckets:read"]);
    expect(tools[1].annotations.readOnlyHint).toBe(false);
  });
  it("preserves legacy API-key write behavior and initialization notification", async () => {
    mocks.api.mockResolvedValue({ user: { id: "owner" } });
    expect((await POST(request("tools/call", "bkt_live_existing", { name: "delete_movement" }))).status).toBe(200);
    expect(mocks.oauth).not.toHaveBeenCalled();
    expect((await POST(request("notifications/initialized", "bkt_live_existing"))).status).toBe(204);
  });
  it("rejects untrusted browser origins before authentication", async () => {
    const res = await POST(request("tools/list", "bkt_live_existing", undefined, "https://evil.example"));
    expect(res.status).toBe(403);
    expect(mocks.api).not.toHaveBeenCalled();
  });
  it("uses supported negotiation and 202 for OAuth notifications", async () => {
    mocks.oauth.mockResolvedValue({ userId: "owner", scopes: ["buckets:read"] });
    const res = await POST(request("initialize", "bkt_oauth_at_read", { protocolVersion: "9999-99-99" }));
    expect((await res.json()).result.protocolVersion).toBe("2025-06-18");
    expect((await POST(request("notifications/initialized", "bkt_oauth_at_read"))).status).toBe(202);
  });
});

// Exercise the installed official MCP client against real route response semantics.
it("supports the SDK Streamable HTTP initialize/list/call lifecycle without a GET stream", async () => {
  mocks.oauth.mockResolvedValue({ userId: "owner", scopes: ["buckets:read"] });
  const errors: Error[] = [];
  const client = new Client({ name: "oauth-test", version: "1.0.0" });
  client.onerror = (error) => errors.push(error);
  const transport = new StreamableHTTPClientTransport(new URL("https://buckets.example/api/mcp"), {
    requestInit: { headers: { Authorization: "Bearer bkt_oauth_at_test" } },
    fetch: async (input, init) => {
      const req = new Request(input, init);
      return req.method === "GET" ? GET(req) : POST(req);
    },
  });
  await client.connect(transport);
  expect((await client.listTools()).tools).toHaveLength(2);
  expect((await client.callTool({ name: "get_overview", arguments: {} })).content).toEqual([{ type: "text", text: JSON.stringify({ ok: true }, null, 2) }]);
  await client.close();
  expect(errors).toEqual([]);
});

it("rejects a bare OAuth token and does not accept OAuth on a legacy alias", async () => {
  mocks.oauth.mockResolvedValue({ userId: "owner", scopes: ["buckets:read"] });
  const bare = request("tools/list", "bkt_oauth_at_test");
  bare.headers.set("Authorization", "bkt_oauth_at_test");
  expect((await POST(bare)).status).toBe(401);
  const alias = new Request("https://buckets.example/api/mcp/sse", { method: "POST", headers: { Authorization: "Bearer bkt_oauth_at_test", "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  expect((await POST(alias)).status).toBe(401);
});
