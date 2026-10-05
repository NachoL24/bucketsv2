import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { getOAuthConfig } from "./config";
import { OAuthError, validateAuthorizationRequest } from "./service";

const issuer = "https://buckets.example";
const callback = "https://chatgpt.com/connector_platform/oauth/callback";
const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
function request(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: "code", client_id: "chatgpt", redirect_uri: callback,
    resource: `${issuer}/api/mcp`, code_challenge: challenge, code_challenge_method: "S256", ...overrides,
  });
}

beforeEach(() => {
  vi.stubEnv("OAUTH_MCP_ISSUER", issuer);
  vi.stubEnv("OAUTH_MCP_CLIENT_ID", "chatgpt");
  vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", callback);
});
afterEach(() => vi.unstubAllEnvs());

describe("OAuth configuration", () => {
  it("uses a canonical origin and statically configured callback allowlist", () => {
    expect(getOAuthConfig()).toEqual({ issuer, clientId: "chatgpt", resource: `${issuer}/api/mcp`, redirectUris: [callback] });
    vi.stubEnv("OAUTH_MCP_ISSUER", `${issuer}/`);
    expect(getOAuthConfig()?.issuer).toBe(issuer);
  });

  it.each(["OAUTH_MCP_ISSUER", "OAUTH_MCP_CLIENT_ID", "OAUTH_MCP_REDIRECT_URIS"])("stays disabled without %s", (name) => {
    vi.stubEnv(name, "");
    expect(getOAuthConfig()).toBeNull();
  });

  it.each(["http://buckets.example", `${issuer}/path`, `${issuer}?x=1`, `${issuer}/#fragment`, "https://user:pass@buckets.example", "not-a-url"])("rejects unsafe issuer %s", (value) => {
    vi.stubEnv("OAUTH_MCP_ISSUER", value);
    expect(getOAuthConfig()).toBeNull();
  });

  it.each(["http://client.example/callback", `${callback}#fragment`, `${callback}#`, "https://chatgpt.com/call\nback", "https://user:pass@chatgpt.com/callback", `${callback},`])("rejects unsafe callback configuration %s", (value) => {
    vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", value);
    expect(getOAuthConfig()).toBeNull();
  });

  it("allows exact loopback HTTP only outside production", () => {
    vi.stubEnv("OAUTH_MCP_ISSUER", "http://localhost:3000");
    vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", "http://127.0.0.1:4000/callback");
    expect(getOAuthConfig()?.resource).toBe("http://localhost:3000/api/mcp");
    vi.stubEnv("NODE_ENV", "production");
    expect(getOAuthConfig()).toBeNull();
  });
});

describe("OAuth authorization request validation", () => {
  it("defaults to read-only and preserves opaque state", () => {
    expect(validateAuthorizationRequest(request({ state: "opaque&state" }))).toEqual({
      clientId: "chatgpt", redirectUri: callback, resource: `${issuer}/api/mcp`,
      codeChallenge: challenge, state: "opaque&state", scopes: ["buckets:read"],
    });
  });

  it("accepts explicit read/write consent", () => {
    expect(validateAuthorizationRequest(request({ scope: "buckets:read buckets:write" })).scopes).toEqual(["buckets:read", "buckets:write"]);
  });

  it.each([
    ["client_id", "attacker", "invalid_client"],
    ["redirect_uri", `${callback}/`, "invalid_request"],
    ["redirect_uri", "https://evil.example/callback", "invalid_request"],
    ["redirect_uri", `${callback}?redirect=https://evil.example`, "invalid_request"],
    ["response_type", "token", "unsupported_response_type"],
    ["resource", "https://evil.example/api/mcp", "invalid_target"],
    ["resource", `${issuer}/api/mcp/`, "invalid_target"],
    ["code_challenge_method", "plain", "invalid_request"],
    ["code_challenge", "short", "invalid_request"],
    ["code_challenge", "=".repeat(43), "invalid_request"],
    ["scope", "buckets:admin", "invalid_scope"],
    ["scope", "", "invalid_scope"],
    ["scope", "buckets:read\tbuckets:write", "invalid_scope"],
    ["response_mode", "form_post", "invalid_request"],
  ])("rejects %s=%s", (key, value, error) => {
    expect(() => validateAuthorizationRequest(request({ [key]: value }))).toThrow(expect.objectContaining({ error }));
  });

  it.each(["client_id", "redirect_uri", "response_type", "resource", "code_challenge", "code_challenge_method"])("rejects missing %s", (key) => {
    const params = request();
    params.delete(key);
    expect(() => validateAuthorizationRequest(params)).toThrow(OAuthError);
  });

  it.each(["client_id", "redirect_uri", "resource", "scope", "state", "code_challenge"])("rejects duplicate %s", (key) => {
    const params = request({ [key]: key === "scope" ? "buckets:read" : key === "state" ? "state" : request().get(key)! });
    params.append(key, params.get(key)!);
    expect(() => validateAuthorizationRequest(params)).toThrow(expect.objectContaining({ error: "invalid_request" }));
  });

  it("does not authenticate a public client with a supplied secret", () => {
    expect(() => validateAuthorizationRequest(request({ client_secret: "pretend-secret" }))).toThrow(expect.objectContaining({ error: "invalid_client" }));
  });
});
