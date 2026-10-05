import type { PrismaClient } from "@prisma/client";
import { validateApiKey } from "@/server/auth/api-keys";
import { getOAuthConfig, validateOAuthAccessToken } from "@/server/oauth";

export async function authenticateMcp(db: PrismaClient, token: string) {
  if (token.startsWith("bkt_live_")) {
    const result = await validateApiKey(db, token);
    return result ? { userId: result.user.id, scopes: undefined, oauth: false } : null;
  }
  const result = await validateOAuthAccessToken(db, token);
  return result ? { userId: result.userId, scopes: result.scopes, oauth: true } : null;
}

export function mcpChallenge(scope?: string): string {
  const config = getOAuthConfig();
  const parts = ["Bearer"];
  if (config) parts.push(`resource_metadata="${config.issuer}/.well-known/oauth-protected-resource/api/mcp"`);
  if (scope) parts.push('error="insufficient_scope"');
  // Discovery starts read-only even though the authorization server supports writes.
  parts.push(`scope="${scope ?? "buckets:read"}"`);
  return parts[0] + (parts.length > 1 ? " " + parts.slice(1).join(", ") : "");
}

export function validMcpOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser MCP clients do not send Origin.
  const config = getOAuthConfig();
  const allowedOrigin = config?.issuer ?? new URL(request.url).origin;
  return origin === allowedOrigin;
}
