import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { getOAuthConfig, OAUTH_SCOPES, type OAuthConfig } from "./config";
import { OAuthError } from "./errors";

const FORM_LIMIT_BYTES = 16_384;
export const CONSENT_TTL_SECONDS = 600;

export class OAuthHttpError extends Error {
  constructor(
    public readonly error: string,
    public readonly error_description: string,
    public readonly status = 400,
  ) {
    super(error_description);
  }
}

export const oauthPrivateHeaders = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export function oauthJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: oauthPrivateHeaders });
}

export function oauthErrorResponse(error: unknown) {
  // OAuth service errors deliberately expose only protocol-safe details. Never
  // serialize arbitrary errors, request bodies, codes or bearer credentials.
  if (
    error instanceof Error && "error" in error && "error_description" in error &&
    "status" in error && typeof error.error === "string" &&
    typeof error.error_description === "string" && typeof error.status === "number"
  ) {
    return oauthJson({ error: error.error, error_description: error.error_description }, error.status);
  }
  return oauthJson({ error: "server_error", error_description: "No se pudo completar la solicitud." }, 500);
}

export function requireOAuthConfig(): OAuthConfig {
  const config = getOAuthConfig();
  if (!config) throw new OAuthHttpError("temporarily_unavailable", "OAuth no está configurado.", 503);
  return config;
}

export function oauthRedirect(location: URL | string) {
  return NextResponse.redirect(location, { status: 303, headers: oauthPrivateHeaders });
}

/** Only form posts are accepted, with a streaming bound even without Content-Length. */
export async function readOAuthForm(request: Request): Promise<URLSearchParams> {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    throw new OAuthHttpError("invalid_request", "Usa application/x-www-form-urlencoded.", 415);
  }
  if (Number(request.headers.get("content-length")) > FORM_LIMIT_BYTES) {
    throw new OAuthHttpError("invalid_request", "Solicitud demasiado grande.", 413);
  }
  const reader = request.body?.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > FORM_LIMIT_BYTES) {
          await reader.cancel();
          throw new OAuthHttpError("invalid_request", "Solicitud demasiado grande.", 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  for (const key of params.keys()) {
    if (params.getAll(key).length !== 1) {
      throw new OAuthHttpError("invalid_request", "Hay parámetros duplicados.");
    }
  }
  return params;
}

/** POSTs that use the user's login cookie must originate at our public origin. */
export function requireSameOrigin(request: Request, config: OAuthConfig) {
  if (request.headers.get("origin") !== new URL(config.issuer).origin) {
    throw new OAuthHttpError("invalid_request", "La solicitud no pertenece a esta sesión.", 403);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new OAuthHttpError("invalid_request", "La solicitud no pertenece a esta sesión.", 403);
  }
}

function csrfSecret() {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new OAuthHttpError("temporarily_unavailable", "La sesión no está configurada.", 503);
  return secret;
}

function signPayload(payload: Record<string, unknown>) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", csrfSecret()).update(`buckets-oauth-ui:v1:${encoded}`).digest("base64url");
  return `${encoded}.${mac}`;
}

function readPayload(value: string | undefined): Record<string, unknown> | null {
  if (!value || value.length > 6_000) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  const expected = createHmac("sha256", csrfSecret()).update(`buckets-oauth-ui:v1:${parts[0]}`).digest();
  const actual = Buffer.from(parts[1], "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const record = payload as Record<string, unknown>;
    if (typeof record.expiresAt !== "number" || record.expiresAt <= Date.now()) return null;
    return record;
  } catch {
    return null;
  }
}

export type ConsentRequest = { query: string; userId: string; nonce: string };

export function consentCookieName(config: OAuthConfig) {
  // __Host- forbids Domain and non-root paths, defending against subdomain cookie injection.
  return new URL(config.issuer).protocol === "https:" ? "__Host-buckets-oauth-consent" : "buckets-oauth-consent";
}

export function consentCookieOptions(config: OAuthConfig) {
  return {
    httpOnly: true,
    secure: new URL(config.issuer).protocol === "https:",
    sameSite: "lax" as const,
    path: "/",
    maxAge: CONSENT_TTL_SECONDS,
  };
}

export function createConsentRequest(query: string, userId: string) {
  const payload: ConsentRequest = { query, userId, nonce: randomBytes(32).toString("base64url") };
  const signed = signPayload({ ...payload, purpose: "consent", expiresAt: Date.now() + CONSENT_TTL_SECONDS * 1000 });
  // A cookie must fit comfortably within the browser's 4 KiB limit.
  if (signed.length > 3_800) throw new OAuthHttpError("invalid_request", "Solicitud demasiado grande.");
  return signed;
}

export function readConsentRequest(value: string | undefined, userId: string): ConsentRequest | null {
  const payload = readPayload(value);
  if (!payload || payload.purpose !== "consent" || payload.userId !== userId ||
    typeof payload.query !== "string" || typeof payload.nonce !== "string") return null;
  return { query: payload.query, userId, nonce: payload.nonce };
}

export function createRevocationCsrf(userId: string, grantId: string) {
  return signPayload({ purpose: "revoke", userId, grantId, nonce: randomBytes(32).toString("base64url"), expiresAt: Date.now() + CONSENT_TTL_SECONDS * 1000 });
}

export function verifyRevocationCsrf(value: string | undefined, userId: string, grantId: string) {
  const payload = readPayload(value);
  return !!payload && payload.purpose === "revoke" && payload.userId === userId && payload.grantId === grantId;
}

export function authorizationCallback(
  config: OAuthConfig,
  request: { redirectUri: string; state?: string },
  result: Record<string, string>,
) {
  // Defense in depth: only a registered exact redirect can receive even an error.
  if (!config.redirectUris.includes(request.redirectUri)) {
    throw new OAuthHttpError("invalid_request", "El destino de la conexión no está registrado.");
  }
  const callback = new URL(request.redirectUri);
  for (const [key, value] of Object.entries(result)) callback.searchParams.set(key, value);
  if (request.state !== undefined) callback.searchParams.set("state", request.state);
  callback.searchParams.set("iss", config.issuer);
  return callback;
}

/** RFC 6749 errors may return to a client only after its callback is trusted. */
export function authorizationValidationErrorCallback(config: OAuthConfig, params: URLSearchParams, error: unknown) {
  if (!(error instanceof OAuthError)) return null;
  for (const key of params.keys()) if (params.getAll(key).length !== 1) return null;
  if (params.get("client_id") !== config.clientId) return null;
  const redirectUri = params.get("redirect_uri");
  const state = params.get("state");
  if (!redirectUri || !config.redirectUris.includes(redirectUri) || (state !== null && state.length > 2048)) return null;
  return authorizationCallback(config, { redirectUri, ...(state !== null ? { state } : {}) }, {
    error: error.error,
    error_description: error.error_description,
  });
}

export function authorizationServerMetadata(config: OAuthConfig) {
  return {
    issuer: config.issuer,
    authorization_endpoint: `${config.issuer}/oauth/authorize`,
    token_endpoint: `${config.issuer}/oauth/token`,
    revocation_endpoint: `${config.issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: OAUTH_SCOPES,
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadata(config: OAuthConfig) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: OAUTH_SCOPES,
    resource_name: "Buckets MCP",
  };
}
