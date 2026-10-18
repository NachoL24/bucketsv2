import { SecureSession, type MobileSecureSession } from "@/lib/mobile/secure-session";
import { IndexedDbOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";
import { getMobileApiBaseUrl } from "./auth-client";

export interface MobileAuthRefreshResponse {
  accessToken: string;
  refreshToken: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
}

export const MOBILE_ACCESS_TOKEN_PREFIX = "bkt_mobile_at_";
export const MOBILE_REFRESH_TOKEN_PREFIX = "bkt_mobile_rt_";

export const MOBILE_ACCESS_TOKEN_PATTERN = /^bkt_mobile_at_[A-Za-z0-9_-]{43}$/;
export const MOBILE_REFRESH_TOKEN_PATTERN = /^bkt_mobile_rt_[A-Za-z0-9_-]{43}$/;

export function isWellFormedAccessToken(value: unknown): value is string {
  return typeof value === "string" && MOBILE_ACCESS_TOKEN_PATTERN.test(value);
}

export function isWellFormedRefreshToken(value: unknown): value is string {
  return typeof value === "string" && MOBILE_REFRESH_TOKEN_PATTERN.test(value);
}

export async function readSession(): Promise<MobileSecureSession | null> {
  try {
    return (await SecureSession.getSession()).session;
  } catch {
    return null;
  }
}

function absoluteBaseUrl(baseUrl?: string): string {
  return getMobileApiBaseUrl(baseUrl);
}

/**
 * Validates rotated response token shapes using mobile auth validation principles.
 */
export function validateMobileRefreshResponse(data: unknown): MobileAuthRefreshResponse {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid response format from mobile auth server");
  }

  const res = data as Record<string, unknown>;

  if (typeof res.accessToken !== "string" || !isWellFormedAccessToken(res.accessToken.trim())) {
    throw new Error("Response is missing valid accessToken");
  }

  if (typeof res.refreshToken !== "string" || !isWellFormedRefreshToken(res.refreshToken.trim())) {
    throw new Error("Response is missing valid refreshToken");
  }

  return {
    accessToken: res.accessToken.trim(),
    refreshToken: res.refreshToken.trim(),
    expiresAt: typeof res.expiresAt === "string" ? res.expiresAt : undefined,
    refreshExpiresAt: typeof res.refreshExpiresAt === "string" ? res.refreshExpiresAt : undefined,
  };
}

let activeRefreshPromise: Promise<MobileSecureSession | null> | null = null;

export async function refreshSession(baseUrl?: string): Promise<MobileSecureSession | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const { session } = await SecureSession.getSession();
      if (!session) {
        await SecureSession.clearSession();
        return null;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      let response: Response;
      try {
        response = await fetch(`${absoluteBaseUrl(baseUrl)}/api/mobile/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ refreshToken: session.refreshToken }),
          signal: controller.signal,
        });
      } catch {
        // Offline/timeout does not prove that the stored credential was revoked.
        return session;
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) {
        if ([400, 401, 403].includes(response.status)) {
          await SecureSession.clearSession();
          return null;
        }
        return session;
      }

      let tokens: MobileAuthRefreshResponse;
      try {
        tokens = validateMobileRefreshResponse(await response.json());
      } catch {
        await SecureSession.clearSession();
        return null;
      }

      const refreshed: MobileSecureSession = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        user: session.user,
      };

      await SecureSession.saveSession(refreshed);
      return refreshed;
    } catch {
      // A native storage failure is not evidence of credential revocation.
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export async function logoutSession(baseUrl?: string): Promise<void> {
  // Finish a bounded in-flight rotation before revoking its latest credential.
  await activeRefreshPromise;
  const session = await readSession();
  try {
    if (session) {
      await fetch(`${absoluteBaseUrl(baseUrl)}/api/mobile/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
    }
  } catch {
    // Local logout must complete even if remote revocation cannot be reached.
  } finally {
    await SecureSession.clearSession();
    if (session) {
      try { await new IndexedDbOverviewSnapshotRepository().remove(session.user.id); }
      catch { /* User scoping still prevents another account from reading this cache. */ }
    }
  }
}

export const mobileSessionLifecycle = {
  readSession,
  refreshSession,
  logout: logoutSession,
  validateMobileRefreshResponse,
};
