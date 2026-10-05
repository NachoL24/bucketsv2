import { cookies } from "next/headers";

import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { createAuthorizationCode, validateAuthorizationRequest } from "@/server/oauth";
import {
  authorizationCallback, authorizationValidationErrorCallback, consentCookieName, consentCookieOptions, createConsentRequest,
  oauthErrorResponse, OAuthHttpError, oauthRedirect, readConsentRequest,
  readOAuthForm, requireOAuthConfig, requireSameOrigin,
} from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const config = requireOAuthConfig();
    const url = new URL(request.url);
    const params = url.searchParams;
    // Validate before login or issuing a cookie. Invalid/unregistered callbacks
    // must never receive a redirect, including an OAuth error response.
    try {
      validateAuthorizationRequest(params);
    } catch (error) {
      const callback = authorizationValidationErrorCallback(config, params, error);
      if (callback) return oauthRedirect(callback);
      throw error;
    }
    // Next's standalone server reconstructs request.url with its internal host
    // and port, even behind HTTPS ingress. The ingress must preserve Host;
    // compare that authority to the configured issuer, never forwarded headers.
    // A missing Host falls back to the URL for direct Request callers.
    const authority = request.headers.get("host") ?? url.host;
    if (authority.toLowerCase() !== new URL(config.issuer).host) {
      return oauthRedirect(new URL(`/oauth/authorize?${params.toString()}`, config.issuer));
    }
    const session = await auth();
    if (!session?.user?.id) {
      const login = new URL("/login", config.issuer);
      login.searchParams.set("callbackUrl", `/oauth/authorize?${params.toString()}`);
      return oauthRedirect(login);
    }
    const response = oauthRedirect(new URL("/oauth/consent", config.issuer));
    response.cookies.set(
      consentCookieName(config),
      createConsentRequest(params.toString(), session.user.id),
      consentCookieOptions(config),
    );
    return response;
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const config = requireOAuthConfig();
    requireSameOrigin(request, config);
    const session = await auth();
    if (!session?.user?.id) throw new OAuthHttpError("access_denied", "Vuelve a iniciar sesión.", 401);
    const form = await readOAuthForm(request);
    const cookie = (await cookies()).get(consentCookieName(config))?.value;
    const consent = readConsentRequest(cookie, session.user.id);
    if (!consent || form.get("csrf") !== consent.nonce) {
      throw new OAuthHttpError("invalid_request", "La solicitud venció o no pertenece a esta sesión.", 403);
    }
    // Never trust posted scopes, redirect_uri, state, resource or PKCE values.
    const authorization = validateAuthorizationRequest(new URLSearchParams(consent.query));
    const decision = form.get("decision");
    let callback: URL;
    if (decision === "deny") {
      callback = authorizationCallback(config, authorization, { error: "access_denied", error_description: "El usuario canceló la conexión." });
    } else if (decision === "allow") {
      const { code } = await createAuthorizationCode(db, session.user.id, authorization);
      callback = authorizationCallback(config, authorization, { code });
    } else {
      throw new OAuthHttpError("invalid_request", "Selecciona autorizar o cancelar.");
    }
    const response = oauthRedirect(callback);
    response.cookies.set(consentCookieName(config), "", { ...consentCookieOptions(config), maxAge: 0 });
    return response;
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
