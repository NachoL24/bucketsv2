export const OAUTH_SCOPES = ["buckets:read", "buckets:write"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export type OAuthConfig = {
  issuer: string;
  clientId: string;
  redirectUris: string[];
  resource: string;
};

function secureUrl(value: string, development: boolean): URL | null {
  try {
    // Reject URL-parser normalization surprises and even an empty fragment.
    if (/[\s\u0000-\u001f\u007f]/.test(value) || value.includes("#")) return null;
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === "https:") return url;
    if (development && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return url;
  } catch {
    // Malformed or partial configuration never enables OAuth.
  }
  return null;
}

/** Static public-client registration. Never derive issuer/resource from request headers. */
export function getOAuthConfig(): OAuthConfig | null {
  const issuerValue = process.env.OAUTH_MCP_ISSUER?.trim();
  const clientId = process.env.OAUTH_MCP_CLIENT_ID?.trim();
  const redirectsValue = process.env.OAUTH_MCP_REDIRECT_URIS?.trim();
  if (!issuerValue || !clientId || !redirectsValue || clientId.length > 512) return null;
  const development = process.env.NODE_ENV !== "production";
  const issuer = secureUrl(issuerValue, development);
  if (!issuer || issuer.pathname !== "/" || issuer.search || issuerValue.replace(/\/$/, "") !== issuer.origin) return null;
  const redirectUris = redirectsValue.split(",").map((value) => value.trim());
  if (redirectUris.some((value) => !value || value.length > 2048 || !secureUrl(value, development))) return null;
  return { issuer: issuer.origin, clientId, redirectUris: [...new Set(redirectUris)], resource: `${issuer.origin}/api/mcp` };
}
