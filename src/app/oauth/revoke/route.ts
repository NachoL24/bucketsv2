import { db } from "@/server/db";
import { revokeOAuthToken } from "@/server/oauth";
import { OAuthHttpError, oauthErrorResponse, oauthJson, readOAuthForm, requireOAuthConfig } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    requireOAuthConfig();
    if (request.headers.has("authorization")) {
      throw new OAuthHttpError("invalid_client", "Este cliente público usa client_id sin secreto.", 401);
    }
    await revokeOAuthToken(db, await readOAuthForm(request));
    return oauthJson({});
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
