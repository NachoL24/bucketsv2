import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { OAuthGrant, Prisma, PrismaClient } from "@prisma/client";
import { getOAuthConfig, OAUTH_SCOPES, type OAuthConfig } from "./config";
import { OAuthError } from "./errors";

export { OAuthError } from "./errors";
export const OAUTH_CODE_TTL_MS = 5 * 60 * 1000;
export const OAUTH_ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
export const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_PREFIX = "bkt_oauth_code_";
const ACCESS_PREFIX = "bkt_oauth_at_";
const REFRESH_PREFIX = "bkt_oauth_rt_";

type Tx = Prisma.TransactionClient;
export type ValidatedAuthorizationRequest = {
  clientId: string;
  redirectUri: string;
  resource: string;
  scopes: string[];
  state?: string;
  codeChallenge: string;
};
export type OAuthTokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

function requireConfig(): OAuthConfig {
  const config = getOAuthConfig();
  if (!config) throw new OAuthError("temporarily_unavailable", "OAuth is not configured.", 503);
  return config;
}

function rejectDuplicateParameters(params: URLSearchParams) {
  for (const key of new Set(params.keys())) {
    if (params.getAll(key).length !== 1) throw new OAuthError("invalid_request", `Duplicate ${key} parameter.`);
  }
}

function required(params: URLSearchParams, key: string, maxLength = 2048): string {
  const value = params.get(key);
  if (!value || value.length > maxLength) throw new OAuthError("invalid_request", `Missing or invalid ${key}.`);
  return value;
}

function validateClient(params: URLSearchParams, config: OAuthConfig) {
  if (required(params, "client_id", 512) !== config.clientId) throw new OAuthError("invalid_client", "Unknown client.");
  if (params.has("client_secret") || params.has("client_assertion")) throw new OAuthError("invalid_client", "Only the registered public client is supported.");
}

function validateResource(params: URLSearchParams, config: OAuthConfig) {
  if (required(params, "resource") !== config.resource) throw new OAuthError("invalid_target", "The resource must be the configured MCP endpoint.");
}

function parseScopes(value: string | null, fallback = ["buckets:read"]): string[] {
  if (value === null) return [...fallback];
  // OAuth scope values are space-delimited ASCII tokens, not arbitrary whitespace.
  const scopes = value.split(" ");
  if (!scopes.length || scopes.some((scope) => !(OAUTH_SCOPES as readonly string[]).includes(scope))) {
    throw new OAuthError("invalid_scope", "Only buckets:read and buckets:write scopes are supported.");
  }
  return [...new Set(scopes)];
}

export function validateAuthorizationRequest(params: URLSearchParams): ValidatedAuthorizationRequest {
  const config = requireConfig();
  rejectDuplicateParameters(params);
  validateClient(params, config);
  const redirectUri = required(params, "redirect_uri");
  if (!config.redirectUris.includes(redirectUri)) throw new OAuthError("invalid_request", "Unregistered redirect_uri.");
  if (required(params, "response_type") !== "code") throw new OAuthError("unsupported_response_type", "Only authorization code is supported.");
  if (params.has("response_mode") && params.get("response_mode") !== "query") throw new OAuthError("invalid_request", "Only query response mode is supported.");
  validateResource(params, config);
  if (params.get("code_challenge_method") !== "S256") throw new OAuthError("invalid_request", "S256 PKCE is required.");
  const codeChallenge = required(params, "code_challenge", 43);
  if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) throw new OAuthError("invalid_request", "Invalid S256 code_challenge.");
  const state = params.get("state");
  if (state !== null && state.length > 2048) throw new OAuthError("invalid_request", "State is too long.");
  return {
    clientId: config.clientId,
    redirectUri,
    resource: config.resource,
    scopes: parseScopes(params.get("scope")),
    ...(state !== null ? { state } : {}),
    codeChallenge,
  };
}

function makeToken(prefix: string) {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function hashOAuthToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function invalidGrant() {
  return new OAuthError("invalid_grant", "The grant is invalid, expired, revoked, or already used.");
}

/** All grant writers acquire this lock, including revocation, so replay cannot miss a new descendant. */
async function lockGrant(tx: Tx, grantId: string) {
  await tx.$queryRaw`SELECT id FROM oauth_grants WHERE id = ${grantId}::uuid FOR UPDATE`;
  return tx.oAuthGrant.findUnique({ where: { id: grantId } });
}

function activeGrant(grant: OAuthGrant | null, now: Date, config: OAuthConfig): grant is OAuthGrant {
  return !!grant && !grant.revokedAt && grant.expiresAt > now && grant.clientId === config.clientId && grant.resource === config.resource;
}

async function revokeGrant(tx: Tx, grantId: string, now: Date) {
  // Access-token validation always checks the parent grant. Revoking it immediately
  // invalidates all access tokens, refresh tokens, and unredeemed authorization codes.
  await tx.oAuthGrant.updateMany({ where: { id: grantId, revokedAt: null }, data: { revokedAt: now } });
}

export async function createAuthorizationCode(db: PrismaClient, userId: string, request: ValidatedAuthorizationRequest) {
  // Revalidate at issuance: a consent cookie cannot bypass configuration changes.
  const params = new URLSearchParams({
    client_id: request.clientId, redirect_uri: request.redirectUri, resource: request.resource,
    response_type: "code", scope: request.scopes.join(" "), code_challenge: request.codeChallenge, code_challenge_method: "S256",
  });
  const validated = validateAuthorizationRequest(params);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OAUTH_CODE_TTL_MS);
  const code = makeToken(CODE_PREFIX);
  const grant = await db.oAuthGrant.create({
    data: {
      userId, clientId: validated.clientId, resource: validated.resource, scopes: validated.scopes,
      expiresAt: new Date(now.getTime() + OAUTH_REFRESH_TOKEN_TTL_MS),
      authorizationCode: { create: { codeHash: hashOAuthToken(code), redirectUri: validated.redirectUri, codeChallenge: validated.codeChallenge, expiresAt } },
    },
  });
  return { code, expiresAt, grantId: grant.id };
}

async function issueTokens(tx: Tx, grant: OAuthGrant, scopes: string[], now: Date): Promise<OAuthTokenResponse> {
  const accessToken = makeToken(ACCESS_PREFIX);
  const refreshToken = makeToken(REFRESH_PREFIX);
  const accessExpiresAt = new Date(Math.min(now.getTime() + OAUTH_ACCESS_TOKEN_TTL_MS, grant.expiresAt.getTime()));
  await tx.oAuthAccessToken.create({ data: { grantId: grant.id, tokenHash: hashOAuthToken(accessToken), scopes, expiresAt: accessExpiresAt } });
  await tx.oAuthRefreshToken.create({ data: { grantId: grant.id, tokenHash: hashOAuthToken(refreshToken), scopes, expiresAt: grant.expiresAt } });
  await tx.oAuthGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } });
  return { access_token: accessToken, token_type: "Bearer", expires_in: Math.max(0, Math.floor((accessExpiresAt.getTime() - now.getTime()) / 1000)), refresh_token: refreshToken, scope: scopes.join(" ") };
}

export async function exchangeAuthorizationCode(db: PrismaClient, body: URLSearchParams): Promise<OAuthTokenResponse> {
  const config = requireConfig();
  rejectDuplicateParameters(body);
  validateClient(body, config);
  validateResource(body, config);
  if (required(body, "grant_type") !== "authorization_code") throw new OAuthError("unsupported_grant_type", "Expected authorization_code.");
  const code = required(body, "code", 512);
  const redirectUri = required(body, "redirect_uri");
  const verifier = required(body, "code_verifier", 128);
  if (!code.startsWith(CODE_PREFIX) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw invalidGrant();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const result = await db.$transaction(async (tx) => {
    const stored = await tx.oAuthAuthorizationCode.findUnique({ where: { codeHash: hashOAuthToken(code) } });
    if (!stored || stored.redirectUri !== redirectUri || !config.redirectUris.includes(redirectUri)) return invalidGrant();
    if (stored.codeChallenge.length !== challenge.length || !timingSafeEqual(Buffer.from(stored.codeChallenge), Buffer.from(challenge))) return invalidGrant();
    const grant = await lockGrant(tx, stored.grantId);
    const now = new Date();
    if (!activeGrant(grant, now, config)) return invalidGrant();
    const consumed = await tx.oAuthAuthorizationCode.updateMany({
      where: { id: stored.id, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      // A replay with the correct verifier revokes any tokens already minted.
      await revokeGrant(tx, grant.id, now);
      return invalidGrant();
    }
    return issueTokens(tx, grant, grant.scopes, now);
  });
  // Throw after commit: throwing inside the transaction would roll back replay revocation.
  if (result instanceof OAuthError) throw result;
  return result;
}

export async function refreshAccessToken(db: PrismaClient, body: URLSearchParams): Promise<OAuthTokenResponse> {
  const config = requireConfig();
  rejectDuplicateParameters(body);
  validateClient(body, config);
  validateResource(body, config);
  if (required(body, "grant_type") !== "refresh_token") throw new OAuthError("unsupported_grant_type", "Expected refresh_token.");
  const token = required(body, "refresh_token", 512);
  if (!token.startsWith(REFRESH_PREFIX)) throw invalidGrant();
  const requestedScope = body.get("scope");
  const result = await db.$transaction(async (tx) => {
    const stored = await tx.oAuthRefreshToken.findUnique({ where: { tokenHash: hashOAuthToken(token) } });
    if (!stored) return invalidGrant();
    const grant = await lockGrant(tx, stored.grantId);
    const now = new Date();
    if (!activeGrant(grant, now, config)) return invalidGrant();
    // Read again after acquiring the family lock: another rotation may have won.
    const current = await tx.oAuthRefreshToken.findUnique({ where: { id: stored.id } });
    if (!current || current.usedAt || current.expiresAt <= now) {
      await revokeGrant(tx, grant.id, now);
      return invalidGrant();
    }
    const scopes = parseScopes(requestedScope, current.scopes);
    if (scopes.some((scope) => !current.scopes.includes(scope))) return new OAuthError("invalid_scope", "A refresh token cannot expand its granted scope.");
    const consumed = await tx.oAuthRefreshToken.updateMany({ where: { id: current.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (consumed.count !== 1) {
      await revokeGrant(tx, grant.id, now);
      return invalidGrant();
    }
    return issueTokens(tx, grant, scopes, now);
  });
  if (result instanceof OAuthError) throw result;
  return result;
}

export async function validateOAuthAccessToken(db: PrismaClient, token: string) {
  const config = getOAuthConfig();
  if (!config || !token.startsWith(ACCESS_PREFIX) || token.length > 512) return null;
  const now = new Date();
  const stored = await db.oAuthAccessToken.findFirst({
    where: { tokenHash: hashOAuthToken(token), expiresAt: { gt: now }, grant: { revokedAt: null, expiresAt: { gt: now }, clientId: config.clientId, resource: config.resource } },
    include: { grant: { include: { user: true } } },
  });
  if (!stored) return null;
  return { user: stored.grant.user, userId: stored.grant.userId, grantId: stored.grantId, clientId: stored.grant.clientId, resource: stored.grant.resource, scopes: stored.scopes };
}

/** RFC 7009: unknown tokens succeed without disclosing their existence. Either token revokes its family. */
export async function revokeOAuthToken(db: PrismaClient, body: URLSearchParams): Promise<void> {
  const config = requireConfig();
  rejectDuplicateParameters(body);
  validateClient(body, config);
  const token = required(body, "token", 512);
  // token_type_hint is advisory; search by the token namespace even for an
  // unknown or incorrect hint (RFC 7009 section 2.1).
  const tokenHash = hashOAuthToken(token);
  const stored = token.startsWith(ACCESS_PREFIX)
    ? await db.oAuthAccessToken.findUnique({ where: { tokenHash }, select: { grantId: true } })
    : token.startsWith(REFRESH_PREFIX)
      ? await db.oAuthRefreshToken.findUnique({ where: { tokenHash }, select: { grantId: true } })
      : null;
  if (!stored) return;
  await db.$transaction(async (tx) => {
    const grant = await lockGrant(tx, stored.grantId);
    if (grant?.clientId === config.clientId && grant.resource === config.resource) await revokeGrant(tx, grant.id, new Date());
  });
}

export async function listOAuthGrants(db: PrismaClient, userId: string) {
  return db.oAuthGrant.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, clientId: true, resource: true, scopes: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function revokeOAuthGrant(db: PrismaClient, userId: string, grantId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grantId)) return false;
  return db.$transaction(async (tx) => {
    const grant = await lockGrant(tx, grantId);
    if (!grant || grant.userId !== userId) return false;
    await revokeGrant(tx, grant.id, new Date());
    return true;
  });
}
