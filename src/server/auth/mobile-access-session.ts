import type { Session } from "next-auth";

type MobileAccessUser = {
  id: string;
  email: string;
  displayName: string | null;
};

type ResolveSessionFromRequestAuthOptions = {
  authorization: string | null;
  resolveCookieSession: () => Promise<Session | null>;
  validateAccessToken: (accessToken: string) => Promise<{
    user: MobileAccessUser;
    session: { accessExpiresAt: Date };
  } | null>;
};

const MOBILE_ACCESS_TOKEN_PREFIX = "bkt_mobile_at_";

/**
 * Returns null when no Bearer scheme was supplied, and false for a malformed
 * Bearer credential. This distinction prevents an invalid bearer token from
 * silently authenticating as an unrelated cookie session.
 */
export function readMobileAccessBearer(authorization: string | null): string | false | null {
  if (!authorization?.startsWith("Bearer ")) return null;

  const accessToken = authorization.slice("Bearer ".length);
  if (!accessToken.startsWith(MOBILE_ACCESS_TOKEN_PREFIX)) return false;
  return accessToken;
}

export function mobileAccessUserToSession(user: MobileAccessUser, accessExpiresAt: Date): Session {
  return {
    user: { id: user.id, email: user.email, name: user.displayName },
    expires: accessExpiresAt.toISOString(),
  };
}

/** Pure request-auth resolver: side effects are injected for direct testing. */
export async function resolveSessionFromRequestAuth({
  authorization,
  resolveCookieSession,
  validateAccessToken,
}: ResolveSessionFromRequestAuthOptions): Promise<Session | null> {
  const bearer = readMobileAccessBearer(authorization);
  if (bearer === null) return resolveCookieSession();
  if (bearer === false) return null;

  const mobileSession = await validateAccessToken(bearer);
  return mobileSession ? mobileAccessUserToSession(mobileSession.user, mobileSession.session.accessExpiresAt) : null;
}
