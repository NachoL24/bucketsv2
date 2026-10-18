vi.mock("@/server/security/auth-rate-limit", () => ({ checkAuthRateLimit: vi.fn().mockResolvedValue({ allowed: true }) }));
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  cookies: new Map<string, string>(),
  createCode: vi.fn(),
  exchange: vi.fn(),
  refresh: vi.fn(),
  revokeToken: vi.fn(),
  revokeGrant: vi.fn(),
}));

vi.mock("@/server/auth", () => ({ auth: mocks.auth }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => {
  const value = mocks.cookies.get(name);
  return value === undefined ? undefined : { value };
} }) }));
vi.mock("@/server/oauth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/oauth")>(),
  createAuthorizationCode: mocks.createCode,
  exchangeAuthorizationCode: mocks.exchange,
  refreshAccessToken: mocks.refresh,
  revokeOAuthToken: mocks.revokeToken,
  revokeOAuthGrant: mocks.revokeGrant,
}));

import { GET as authorize, POST as consent } from "./authorize/route";
import { POST as token } from "./token/route";
import { POST as revokeToken } from "./revoke/route";
import { POST as revokeConnection } from "./connections/revoke/route";
import { GET as serverMetadata } from "../.well-known/oauth-authorization-server/route";
import { GET as resourceMetadata } from "../.well-known/oauth-protected-resource/route";
import { GET as pathResourceMetadata } from "../.well-known/oauth-protected-resource/api/mcp/route";
import { createRevocationCsrf, readConsentRequest, authorizationCallback } from "@/server/oauth/http";
import { getOAuthConfig } from "@/server/oauth/config";
import { safeOAuthLoginReturn } from "./login-return";

const issuer = "https://buckets.example";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const cookieName = "__Host-buckets-oauth-consent";
const session = { user: { id: "user-1", email: "user@example.com" } };

function params(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    client_id: "chatgpt-buckets", redirect_uri: callback, response_type: "code",
    resource: `${issuer}/api/mcp`, scope: "buckets:read buckets:write",
    code_challenge_method: "S256", code_challenge: "A".repeat(43),
    state: "client-state", ...overrides,
  });
}

function post(path: string, body: Record<string, string>, origin: string | null = issuer) {
  return new Request(`${issuer}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(origin ? { origin } : {}) },
    body: new URLSearchParams(body),
  });
}

async function begin(query = params()) {
  const response = await authorize(new Request(`${issuer}/oauth/authorize?${query}`));
  expect(response.status).toBe(303);
  const cookie = response.cookies.get(cookieName)?.value;
  expect(cookie).toBeTruthy();
  mocks.cookies.set(cookieName, cookie!);
  const pending = readConsentRequest(cookie, session.user.id)!;
  return { response, cookie: cookie!, pending };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OAUTH_MCP_ISSUER", issuer);
  vi.stubEnv("OAUTH_MCP_CLIENT_ID", "chatgpt-buckets");
  vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", callback);
  vi.stubEnv("AUTH_SECRET", "test-only-strong-auth-secret-123456789");
  mocks.cookies.clear();
  mocks.auth.mockResolvedValue(session);
  mocks.createCode.mockResolvedValue({ code: "test-code", expiresAt: new Date(), grantId: "grant-1" });
  mocks.exchange.mockResolvedValue({ access_token: "access", refresh_token: "refresh", token_type: "Bearer", expires_in: 900 });
  mocks.refresh.mockResolvedValue({ access_token: "rotated", refresh_token: "next", token_type: "Bearer", expires_in: 900 });
  mocks.revokeGrant.mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("OAuth discovery", () => {
  it("publishes canonical S256 public-client metadata and both protected-resource locations", async () => {
    expect(await serverMetadata().json()).toMatchObject({
      issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
      token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
    const resource = await resourceMetadata().json();
    expect(resource).toMatchObject({ resource: `${issuer}/api/mcp`, authorization_servers: [issuer] });
    expect(await pathResourceMetadata().json()).toEqual(resource);
    expect(serverMetadata().headers.get("access-control-allow-origin")).toBe("*");
  });

  it("fails closed when OAuth is unconfigured", async () => {
    vi.stubEnv("OAUTH_MCP_ISSUER", "");
    expect(serverMetadata().status).toBe(503);
    expect((await authorize(new Request(`${issuer}/oauth/authorize?${params()}`))).status).toBe(503);
    expect((await token(post("/oauth/token", { grant_type: "authorization_code" }))).status).toBe(503);
  });
});

describe("OAuth login and consent", () => {
  it("rejects unregistered callbacks locally before consulting the login session", async () => {
    const response = await authorize(new Request(`${issuer}/oauth/authorize?${params({ redirect_uri: "https://evil.example/callback" })}`));
    expect(response.status).toBe(400);
    expect(response.headers.has("location")).toBe(false);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it("rejects duplicate authorization parameters without redirecting", async () => {
    const query = params();
    query.append("redirect_uri", "https://evil.example");
    const response = await authorize(new Request(`${issuer}/oauth/authorize?${query}`));
    expect(response.status).toBe(400);
    expect(response.headers.has("location")).toBe(false);
  });

  it("returns protocol errors only to an independently validated callback, with iss and state", async () => {
    const response = await authorize(new Request(`${issuer}/oauth/authorize?${params({ scope: "unsupported" })}`));
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get("location")!);
    expect(target.origin + target.pathname).toBe(callback);
    expect(target.searchParams.get("error")).toBe("invalid_scope");
    expect(target.searchParams.get("iss")).toBe(issuer);
    expect(target.searchParams.get("state")).toBe("client-state");
    expect(mocks.auth).not.toHaveBeenCalled();
    const unknown = await authorize(new Request(`${issuer}/oauth/authorize?${params({ client_id: "unknown", scope: "unsupported" })}`));
    expect(unknown.status).toBe(400);
    expect(unknown.headers.has("location")).toBe(false);
  });

  it("preserves the validated authorization through login and requires explicit consent", async () => {
    mocks.auth.mockResolvedValueOnce(null);
    const query = params({ state: "state with + & = values" });
    const login = await authorize(new Request(`${issuer}/oauth/authorize?${query}`));
    const loginUrl = new URL(login.headers.get("location")!);
    expect(loginUrl.origin).toBe(issuer);
    expect(loginUrl.pathname).toBe("/login");
    const returnTo = safeOAuthLoginReturn(loginUrl.searchParams.get("callbackUrl"));
    expect(returnTo).toBe(`/oauth/authorize?${query}`);
    expect(mocks.createCode).not.toHaveBeenCalled();
    const response = await authorize(new Request(new URL(returnTo, issuer)));
    const cookie = response.cookies.get(cookieName)!.value;
    mocks.cookies.set(cookieName, cookie);
    const pending = readConsentRequest(cookie, session.user.id)!;
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(response.headers.get("set-cookie")).toMatch(/Secure/i);
    expect(response.headers.get("set-cookie")).toMatch(/SameSite=lax/i);
    expect(mocks.createCode).not.toHaveBeenCalled();
    const allowed = await consent(post("/oauth/authorize", {
      decision: "allow", csrf: pending.nonce,
      redirect_uri: "https://evil.example", scope: "other", state: "tampered",
    }));
    const result = new URL(allowed.headers.get("location")!);
    expect(result.origin + result.pathname).toBe(callback);
    expect(result.searchParams.get("state")).toBe("state with + & = values");
    expect(result.searchParams.get("iss")).toBe(issuer);
    expect(result.searchParams.get("code")).toBe("test-code");
    expect(mocks.createCode).toHaveBeenCalledWith({}, "user-1", expect.objectContaining({
      redirectUri: callback, scopes: ["buckets:read", "buckets:write"], state: "state with + & = values",
    }));
    expect(allowed.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
    expect(allowed.headers.get("cache-control")).toBe("no-store");
  });

  it("canonicalizes the authorization origin without setting a cookie on another host", async () => {
    const response = await authorize(new Request(`https://other.example/oauth/authorize?${params()}`));
    expect(new URL(response.headers.get("location")!).origin).toBe(issuer);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it.each(["http://127.0.0.1:3000", "https://container.internal:3000"])(
    "resumes anonymous authorization through the public Host despite Next's internal URL %s", async (internalOrigin) => {
      mocks.auth.mockResolvedValue(null);
      const query = params();
      const response = await authorize(new Request(`${internalOrigin}/oauth/authorize?${query}`, {
        headers: { host: new URL(issuer).host, "x-forwarded-host": "untrusted.example", "x-forwarded-proto": "https" },
      }));
      const target = new URL(response.headers.get("location")!);
      expect(response.status).toBe(303);
      expect(target.origin + target.pathname).toBe(`${issuer}/login`);
      expect(target.searchParams.get("callbackUrl")).toBe(`/oauth/authorize?${query}`);
      expect(response.headers.has("set-cookie")).toBe(false);
      expect(mocks.auth).toHaveBeenCalledOnce();
      expect(mocks.createCode).not.toHaveBeenCalled();
    },
  );

  it("opens consent for an authenticated public Host behind Next without issuing a grant", async () => {
    const query = params();
    const response = await authorize(new Request(`http://127.0.0.1:3000/oauth/authorize?${query}`, {
      headers: { host: new URL(issuer).host, "x-forwarded-proto": "http" },
    }));
    expect(response.headers.get("location")).toBe(`${issuer}/oauth/consent`);
    const cookie = response.cookies.get(cookieName)!;
    expect(readConsentRequest(cookie.value, session.user.id)?.query).toBe(query.toString());
    expect(response.headers.get("set-cookie")).toMatch(/Secure;.*SameSite=lax/i);
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it.each(["evil.example", "buckets.example.evil.example", "buckets.example:3000", "buckets.example,evil.example", ""])(
    "does not trust a foreign or ambiguous Host %s even with spoofed forwarded headers", async (host) => {
      const response = await authorize(new Request(`${issuer}/oauth/authorize?${params()}`, {
        headers: { host, "x-forwarded-host": new URL(issuer).host, "x-forwarded-proto": "https", forwarded: `host=${new URL(issuer).host};proto=https` },
      }));
      expect(new URL(response.headers.get("location")!).origin).toBe(issuer);
      expect(response.headers.has("set-cookie")).toBe(false);
      expect(mocks.auth).not.toHaveBeenCalled();
      expect(mocks.createCode).not.toHaveBeenCalled();
    },
  );

  it("sends issuer and state on a denial without issuing an authorization code", async () => {
    const { pending } = await begin();
    const response = await consent(post("/oauth/authorize", { csrf: pending.nonce, decision: "deny" }));
    const result = new URL(response.headers.get("location")!);
    expect(result.searchParams.get("error")).toBe("access_denied");
    expect(result.searchParams.get("iss")).toBe(issuer);
    expect(result.searchParams.get("state")).toBe("client-state");
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it.each(["missing", "wrong", "other-user", "tampered", "expired", "cross-origin", "no-origin", "null-origin"])("blocks %s consent CSRF", async (attack) => {
    const { pending, cookie } = await begin();
    const body: Record<string, string> = { csrf: pending.nonce, decision: "allow" };
    if (attack === "missing") delete body.csrf;
    if (attack === "wrong") body.csrf = "incorrect";
    if (attack === "other-user") mocks.auth.mockResolvedValue({ user: { id: "user-2" } });
    if (attack === "tampered") mocks.cookies.set(cookieName, `A${cookie.slice(1)}`);
    if (attack === "expired") { vi.useFakeTimers(); vi.setSystemTime(Date.now() + 601_000); }
    const origin = attack === "cross-origin" ? "https://evil.example" : attack === "no-origin" ? null : attack === "null-origin" ? "null" : issuer;
    const response = await consent(post("/oauth/authorize", body, origin));
    expect(response.status).toBe(403);
    expect(response.headers.has("location")).toBe(false);
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it("rejects a logged-out consent submission instead of approving or redirecting it", async () => {
    const { pending } = await begin();
    mocks.auth.mockResolvedValue(null);
    const response = await consent(post("/oauth/authorize", { csrf: pending.nonce, decision: "allow" }));
    expect(response.status).toBe(401);
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it("blocks a stale form after cancellation or a newer authorization request", async () => {
    const older = await begin();
    await begin(params({ state: "newer-request" }));
    expect((await consent(post("/oauth/authorize", { csrf: older.pending.nonce, decision: "allow" }))).status).toBe(403);
    mocks.cookies.clear();
    expect((await consent(post("/oauth/authorize", { csrf: older.pending.nonce, decision: "allow" }))).status).toBe(403);
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it("rejects cross-site browser metadata even when the Origin header matches", async () => {
    const { pending } = await begin();
    const request = post("/oauth/authorize", { csrf: pending.nonce, decision: "allow" });
    request.headers.set("sec-fetch-site", "cross-site");
    expect((await consent(request)).status).toBe(403);
    expect(mocks.createCode).not.toHaveBeenCalled();
  });

  it("bounds pending consent cookies and requires a session-signing secret", async () => {
    const oversized = await authorize(new Request(`${issuer}/oauth/authorize?${params({ state: "é".repeat(1000) })}`));
    expect(oversized.status).toBe(400);
    expect(oversized.headers.has("set-cookie")).toBe(false);
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    const unconfigured = await authorize(new Request(`${issuer}/oauth/authorize?${params()}`));
    expect(unconfigured.status).toBe(503);
  });

  it("revalidates callbacks if the registration changes during the consent flow", async () => {
    const { pending } = await begin();
    vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", "https://chatgpt.com/changed_callback");
    const response = await consent(post("/oauth/authorize", { csrf: pending.nonce, decision: "allow" }));
    expect(response.status).toBe(400);
    expect(response.headers.has("location")).toBe(false);
    expect(mocks.createCode).not.toHaveBeenCalled();
    expect(() => authorizationCallback(getOAuthConfig()!, { redirectUri: callback }, { error: "access_denied" })).toThrow();
  });
});

describe("OAuth token and revocation endpoints", () => {
  it("returns code and refresh exchanges with no-store headers", async () => {
    const exchanged = await token(post("/oauth/token", { grant_type: "authorization_code" }));
    expect(exchanged.status).toBe(200);
    expect(exchanged.headers.get("cache-control")).toBe("no-store");
    expect(exchanged.headers.get("pragma")).toBe("no-cache");
    expect((await exchanged.json()).access_token).toBe("access");
    expect((await (await token(post("/oauth/token", { grant_type: "refresh_token" }))).json()).access_token).toBe("rotated");
  });

  it("rejects JSON, duplicated form parameters, unsupported grants and client Basic auth", async () => {
    expect((await token(new Request(`${issuer}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))).status).toBe(415);
    expect((await token(new Request(`${issuer}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=authorization_code&grant_type=refresh_token" }))).status).toBe(400);
    expect((await token(post("/oauth/token", { grant_type: "client_credentials" }))).status).toBe(400);
    const basic = post("/oauth/token", { grant_type: "authorization_code" });
    basic.headers.set("authorization", "Basic abc");
    expect((await token(basic)).status).toBe(401);
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it("bounds token POST bodies without relying on Content-Length and hides arbitrary errors", async () => {
    expect((await token(post("/oauth/token", { grant_type: "authorization_code", code: "a".repeat(17_000) }))).status).toBe(413);
    mocks.exchange.mockRejectedValueOnce(new Error("database failure with secret-token"));
    const response = await token(post("/oauth/token", { grant_type: "authorization_code" }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret-token");
  });

  it("delegates RFC7009 revocation and returns no-store success", async () => {
    const response = await revokeToken(post("/oauth/revoke", { token: "unknown-token", client_id: "chatgpt-buckets" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.revokeToken).toHaveBeenCalledOnce();
  });

  it("binds user revocation to the session, grant and same-origin form", async () => {
    const csrf = createRevocationCsrf("user-1", "grant-1");
    const response = await revokeConnection(post("/oauth/connections/revoke", { csrf, grant_id: "grant-1" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${issuer}/oauth/connections`);
    expect(mocks.revokeGrant).toHaveBeenCalledWith({}, "user-1", "grant-1");
    mocks.revokeGrant.mockClear();
    expect((await revokeConnection(post("/oauth/connections/revoke", { csrf, grant_id: "grant-2" }))).status).toBe(403);
    expect((await revokeConnection(post("/oauth/connections/revoke", { csrf, grant_id: "grant-1" }, "https://evil.example"))).status).toBe(403);
    mocks.auth.mockResolvedValue({ user: { id: "user-2" } });
    expect((await revokeConnection(post("/oauth/connections/revoke", { csrf, grant_id: "grant-1" }))).status).toBe(403);
    expect(mocks.revokeGrant).not.toHaveBeenCalled();
  });

  it.each([null, "null", "https://evil.example"])("rejects revocation with invalid Origin %s before any mutation", async (origin) => {
    const csrf = createRevocationCsrf("user-1", "grant-1");
    const response = await revokeConnection(post("/oauth/connections/revoke", { csrf, grant_id: "grant-1" }, origin));
    expect(response.status).toBe(403);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.revokeGrant).not.toHaveBeenCalled();
  });
});

describe("login return-path safety", () => {
  it.each([undefined, null, "", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/oauth/authorize#token", "/login", "/other", "/oauth/authorize/../token"])("rejects unapproved return path %s", (path) => {
    expect(safeOAuthLoginReturn(path)).toBe("/");
  });
  it("keeps only the intended internal OAuth pages", () => {
    expect(safeOAuthLoginReturn("/oauth/authorize?state=value")).toBe("/oauth/authorize?state=value");
    expect(safeOAuthLoginReturn("/oauth/connections")).toBe("/oauth/connections");
  });
});
