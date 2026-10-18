import { checkAuthRateLimit } from "@/server/security/auth-rate-limit";
import { db } from "@/server/db";
import { exchangeAuthorizationCode, refreshAccessToken } from "@/server/oauth";
import { OAuthHttpError, oauthErrorResponse, oauthJson, readOAuthForm, requireOAuthConfig } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    requireOAuthConfig();
    const rateLimit = await checkAuthRateLimit("oauth-token", request.headers);
    if (!rateLimit.allowed) {
      const response = oauthJson({ error: rateLimit.reason === "limited" ? "slow_down" : "temporarily_unavailable" }, rateLimit.reason === "limited" ? 429 : 503);
      response.headers.set("Retry-After", String(rateLimit.retryAfterSeconds));
      return response;
    }
    if (request.headers.has("authorization")) {
      throw new OAuthHttpError("invalid_client", "Este cliente público usa client_id sin secreto.", 401);
    }
    const form = await readOAuthForm(request);
    if (form.get("grant_type") === "authorization_code") return oauthJson(await exchangeAuthorizationCode(db, form));
    if (form.get("grant_type") === "refresh_token") return oauthJson(await refreshAccessToken(db, form));
    throw new OAuthHttpError("unsupported_grant_type", "Tipo de autorización no soportado.");
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
