import { db } from "@/server/db";
import { exchangeAuthorizationCode, refreshAccessToken } from "@/server/oauth";
import { OAuthHttpError, oauthErrorResponse, oauthJson, readOAuthForm, requireOAuthConfig } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    requireOAuthConfig();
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
