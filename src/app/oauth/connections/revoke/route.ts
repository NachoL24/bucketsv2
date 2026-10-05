import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { revokeOAuthGrant } from "@/server/oauth";
import { OAuthHttpError, oauthErrorResponse, oauthRedirect, readOAuthForm, requireOAuthConfig, requireSameOrigin, verifyRevocationCsrf } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const config = requireOAuthConfig();
    requireSameOrigin(request, config);
    const session = await auth();
    if (!session?.user?.id) throw new OAuthHttpError("access_denied", "Vuelve a iniciar sesión.", 401);
    const form = await readOAuthForm(request);
    const grantId = form.get("grant_id");
    if (!grantId || !verifyRevocationCsrf(form.get("csrf") ?? undefined, session.user.id, grantId)) {
      throw new OAuthHttpError("invalid_request", "La solicitud venció o no pertenece a esta sesión.", 403);
    }
    await revokeOAuthGrant(db, session.user.id, grantId);
    return oauthRedirect(new URL("/oauth/connections", config.issuer));
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
