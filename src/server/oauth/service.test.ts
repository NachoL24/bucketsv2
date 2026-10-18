import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import {
  createAuthorizationCode, exchangeAuthorizationCode, hashOAuthToken,
  listOAuthGrants, refreshAccessToken, revokeOAuthGrant, revokeOAuthToken,
  validateAuthorizationRequest, validateOAuthAccessToken,
} from "./service";

const issuer = "https://buckets.example";
const callback = "https://chatgpt.com/connector_platform/oauth/callback";
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");

beforeEach(async () => {
  vi.stubEnv("OAUTH_MCP_ISSUER", issuer);
  vi.stubEnv("OAUTH_MCP_CLIENT_ID", "chatgpt");
  vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", callback);
  await resetDb();
});
afterEach(() => vi.unstubAllEnvs());

async function makeCode(scope = "buckets:read", email = "oauth@buckets.test") {
  const user = await db.user.create({ data: { email, passwordHash: "hash" } });
  const request = validateAuthorizationRequest(new URLSearchParams({
    response_type: "code", client_id: "chatgpt", redirect_uri: callback,
    resource: `${issuer}/api/mcp`, code_challenge: challenge, code_challenge_method: "S256", scope,
  }));
  const issued = await createAuthorizationCode(db, user.id, request);
  return { user, ...issued };
}
function exchangeBody(code: string, overrides: Record<string, string> = {}) {
  return new URLSearchParams({ grant_type: "authorization_code", client_id: "chatgpt", resource: `${issuer}/api/mcp`, redirect_uri: callback, code, code_verifier: verifier, ...overrides });
}
function refreshBody(refreshToken: string, overrides: Record<string, string> = {}) {
  return new URLSearchParams({ grant_type: "refresh_token", client_id: "chatgpt", resource: `${issuer}/api/mcp`, refresh_token: refreshToken, ...overrides });
}
async function makeTokens(scope = "buckets:read", email?: string) {
  const issued = await makeCode(scope, email);
  return { ...issued, tokens: await exchangeAuthorizationCode(db, exchangeBody(issued.code)) };
}

describe("OAuth code and token lifecycle", () => {
  it("issues user-bound, audience-bound, read-only tokens and persists only credential hashes", async () => {
    const { code, grantId, user, tokens } = await makeTokens();
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 900, scope: "buckets:read" });
    const storedCode = await db.oAuthAuthorizationCode.findUniqueOrThrow({ where: { grantId } });
    const access = await db.oAuthAccessToken.findUniqueOrThrow({ where: { tokenHash: hashOAuthToken(tokens.access_token) } });
    const refresh = await db.oAuthRefreshToken.findUniqueOrThrow({ where: { tokenHash: hashOAuthToken(tokens.refresh_token) } });
    expect(storedCode.codeHash).toBe(hashOAuthToken(code));
    expect(JSON.stringify({ storedCode, access, refresh })).not.toContain(code);
    expect(JSON.stringify({ storedCode, access, refresh })).not.toContain(tokens.access_token);
    expect(JSON.stringify({ storedCode, access, refresh })).not.toContain(tokens.refresh_token);
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toMatchObject({ userId: user.id, grantId, clientId: "chatgpt", resource: `${issuer}/api/mcp`, scopes: ["buckets:read"] });
    await expect(validateOAuthAccessToken(db, tokens.refresh_token)).resolves.toBeNull();
    await expect(validateOAuthAccessToken(db, code)).resolves.toBeNull();
    await expect(validateOAuthAccessToken(db, "bkt_mobile_at_test")).resolves.toBeNull();
  });

  it.each([
    ["client_id", "other", "invalid_client"],
    ["redirect_uri", `${callback}/`, "invalid_grant"],
    ["resource", "https://evil.example/api/mcp", "invalid_target"],
    ["code_verifier", "wrong".repeat(10), "invalid_grant"],
  ])("binds codes to %s", async (key, value, error) => {
    const { code } = await makeCode();
    await expect(exchangeAuthorizationCode(db, exchangeBody(code, { [key]: value }))).rejects.toMatchObject({ error });
    // Invalid attempts cannot consume a legitimate authorization code.
    await expect(exchangeAuthorizationCode(db, exchangeBody(code))).resolves.toMatchObject({ scope: "buckets:read" });
  });

  it("rejects absent resource or verifier and duplicate parameters", async () => {
    const { code } = await makeCode();
    for (const key of ["resource", "code_verifier"]) {
      const body = exchangeBody(code);
      body.delete(key);
      await expect(exchangeAuthorizationCode(db, body)).rejects.toMatchObject({ error: "invalid_request" });
    }
    const duplicate = exchangeBody(code);
    duplicate.append("code", code);
    await expect(exchangeAuthorizationCode(db, duplicate)).rejects.toMatchObject({ error: "invalid_request" });
  });

  it("rejects expired authorization codes", async () => {
    const { code, grantId } = await makeCode();
    await db.oAuthAuthorizationCode.update({ where: { grantId }, data: { expiresAt: new Date(0) } });
    await expect(exchangeAuthorizationCode(db, exchangeBody(code))).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("consumes codes once and revokes tokens on verified code replay", async () => {
    const { code, tokens } = await makeTokens();
    await expect(exchangeAuthorizationCode(db, exchangeBody(code))).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("allows only one concurrent code redemption and revokes the replayed family", async () => {
    const { code } = await makeCode();
    const results = await Promise.allSettled([exchangeAuthorizationCode(db, exchangeBody(code)), exchangeAuthorizationCode(db, exchangeBody(code))]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    for (const result of results) if (result.status === "fulfilled") await expect(validateOAuthAccessToken(db, result.value.access_token)).resolves.toBeNull();
  });

  it("rotates refresh tokens and revokes the complete family on replay", async () => {
    const { tokens, grantId } = await makeTokens();
    const rotated = await refreshAccessToken(db, refreshBody(tokens.refresh_token));
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    await expect(validateOAuthAccessToken(db, rotated.access_token)).resolves.toMatchObject({ grantId });
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
    await expect(validateOAuthAccessToken(db, rotated.access_token)).resolves.toBeNull();
    await expect(refreshAccessToken(db, refreshBody(rotated.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("serializes concurrent refreshes so no descendant survives replay detection", async () => {
    const { tokens, grantId } = await makeTokens();
    const results = await Promise.allSettled([refreshAccessToken(db, refreshBody(tokens.refresh_token)), refreshAccessToken(db, refreshBody(tokens.refresh_token))]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const grant = await db.oAuthGrant.findUniqueOrThrow({ where: { id: grantId } });
    expect(grant.revokedAt).not.toBeNull();
    for (const result of results) if (result.status === "fulfilled") await expect(validateOAuthAccessToken(db, result.value.access_token)).resolves.toBeNull();
  });

  it("does not allow refresh scope escalation, but allows irreversible narrowing", async () => {
    const { tokens } = await makeTokens("buckets:read buckets:write");
    const narrowed = await refreshAccessToken(db, refreshBody(tokens.refresh_token, { scope: "buckets:read" }));
    expect(narrowed.scope).toBe("buckets:read");
    await expect(refreshAccessToken(db, refreshBody(narrowed.refresh_token, { scope: "buckets:read buckets:write" }))).rejects.toMatchObject({ error: "invalid_scope" });
    await expect(refreshAccessToken(db, refreshBody(narrowed.refresh_token))).resolves.toMatchObject({ scope: "buckets:read" });
  });

  it("rejects cross-client or cross-resource refresh without consuming the token", async () => {
    const { tokens } = await makeTokens();
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token, { client_id: "other" }))).rejects.toMatchObject({ error: "invalid_client" });
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token, { resource: "https://other.example/api/mcp" }))).rejects.toMatchObject({ error: "invalid_target" });
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token))).resolves.toMatchObject({ scope: "buckets:read" });
  });

  it("rejects expired access tokens, refresh tokens, and grants", async () => {
    const { tokens, grantId } = await makeTokens();
    await db.oAuthAccessToken.update({ where: { tokenHash: hashOAuthToken(tokens.access_token) }, data: { expiresAt: new Date(0) } });
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
    const next = await refreshAccessToken(db, refreshBody(tokens.refresh_token));
    await db.oAuthRefreshToken.update({ where: { tokenHash: hashOAuthToken(next.refresh_token) }, data: { expiresAt: new Date(0) } });
    await expect(refreshAccessToken(db, refreshBody(next.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
    const other = await makeTokens("buckets:read", "expired@buckets.test");
    await db.oAuthGrant.update({ where: { id: other.grantId }, data: { expiresAt: new Date(0) } });
    await expect(validateOAuthAccessToken(db, other.tokens.access_token)).resolves.toBeNull();
    await expect(refreshAccessToken(db, refreshBody(other.tokens.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
    expect(grantId).not.toBe(other.grantId);
  });

  it("does not extend the absolute 30-day grant lifetime on refresh", async () => {
    const { tokens, grantId } = await makeTokens();
    const grant = await db.oAuthGrant.findUniqueOrThrow({ where: { id: grantId } });
    const rotated = await refreshAccessToken(db, refreshBody(tokens.refresh_token));
    const stored = await db.oAuthRefreshToken.findUniqueOrThrow({ where: { tokenHash: hashOAuthToken(rotated.refresh_token) } });
    expect(stored.expiresAt).toEqual(grant.expiresAt);
  });

  it("fails closed if OAuth configuration changes or is disabled", async () => {
    const { tokens } = await makeTokens();
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "different-client");
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "");
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
    await expect(refreshAccessToken(db, refreshBody(tokens.refresh_token))).rejects.toMatchObject({ error: "temporarily_unavailable", status: 503 });
  });
});

describe("OAuth grant revocation and ownership", () => {
  it("lists only the user's grants without credential hashes", async () => {
    const first = await makeTokens();
    const second = await makeTokens("buckets:read", "second@buckets.test");
    const grants = await listOAuthGrants(db, first.user.id);
    expect(grants).toHaveLength(1);
    expect(grants[0].id).toBe(first.grantId);
    expect(JSON.stringify(grants)).not.toContain("Hash");
    expect(grants[0].id).not.toBe(second.grantId);
  });

  it("prevents one user revoking another user's grant", async () => {
    const first = await makeTokens();
    const second = await makeTokens("buckets:read", "second@buckets.test");
    await expect(revokeOAuthGrant(db, second.user.id, first.grantId)).resolves.toBe(false);
    await expect(validateOAuthAccessToken(db, first.tokens.access_token)).resolves.toMatchObject({ userId: first.user.id });
    await expect(revokeOAuthGrant(db, first.user.id, first.grantId)).resolves.toBe(true);
    await expect(validateOAuthAccessToken(db, first.tokens.access_token)).resolves.toBeNull();
    await expect(refreshAccessToken(db, refreshBody(first.tokens.refresh_token))).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(listOAuthGrants(db, first.user.id)).resolves.toEqual([]);
    await expect(validateOAuthAccessToken(db, second.tokens.access_token)).resolves.toMatchObject({ userId: second.user.id });
  });

  it("revokes by either token and handles unknown tokens and wrong hints idempotently", async () => {
    for (const kind of ["access_token", "refresh_token"] as const) {
      const { tokens } = await makeTokens("buckets:read", `${kind}@buckets.test`);
      await revokeOAuthToken(db, new URLSearchParams({ client_id: "chatgpt", token: tokens[kind], token_type_hint: "unknown" }));
      await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
      await expect(revokeOAuthToken(db, new URLSearchParams({ client_id: "chatgpt", token: tokens[kind] }))).resolves.toBeUndefined();
    }
    await expect(revokeOAuthToken(db, new URLSearchParams({ client_id: "chatgpt", token: "not-a-token" }))).resolves.toBeUndefined();
  });

  it("does not revoke another configured client's grant", async () => {
    const { tokens } = await makeTokens();
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "other-client");
    await revokeOAuthToken(db, new URLSearchParams({ client_id: "other-client", token: tokens.refresh_token }));
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "chatgpt");
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toMatchObject({ clientId: "chatgpt" });
  });

  it("serializes revocation with refresh so newly issued tokens cannot escape", async () => {
    const { user, grantId, tokens } = await makeTokens();
    const results = await Promise.allSettled([refreshAccessToken(db, refreshBody(tokens.refresh_token)), revokeOAuthGrant(db, user.id, grantId)]);
    expect(results[1]).toMatchObject({ status: "fulfilled", value: true });
    if (results[0].status === "fulfilled" && typeof results[0].value !== "boolean") await expect(validateOAuthAccessToken(db, results[0].value.access_token)).resolves.toBeNull();
    await expect(validateOAuthAccessToken(db, tokens.access_token)).resolves.toBeNull();
  });
});
