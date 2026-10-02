import type { LocalMobileUser } from "@/lib/mobile/secure-session";

export interface MobileLoginCredentials {
  email: string;
  password: string;
  deviceLabel?: string;
}

export interface MobileAuthLoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
  user: LocalMobileUser;
}

/**
 * Resolves and validates the explicit absolute remote base URL.
 * Enforces absolute HTTPS URL without embedded credentials.
 */
export function getMobileApiBaseUrl(explicitUrl?: string): string {
  const rawUrl =
    (typeof explicitUrl === "string" && explicitUrl.trim().length > 0)
      ? explicitUrl
      : (typeof import.meta !== "undefined" && import.meta.env?.VITE_MOBILE_API_BASE_URL) ||
        (typeof process !== "undefined" && process.env?.VITE_MOBILE_API_BASE_URL);

  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error(
      "Missing required environment variable VITE_MOBILE_API_BASE_URL. Mobile API base URL must be configured."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Mobile API base URL must be an absolute HTTPS URL.");
  }

  if (
    parsed.protocol !== "https:" ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error("Mobile API base URL must be an absolute HTTPS URL without credentials.");
  }

  return parsed.toString().replace(/\/+$/, "");
}

/**
 * Validates that the remote response contains valid tokens and user payload
 * without persisting credentials or password.
 */
export function validateMobileAuthResponse(data: unknown): MobileAuthLoginResponse {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid response format from mobile auth server");
  }

  const res = data as Record<string, unknown>;

  if (typeof res.accessToken !== "string" || !res.accessToken.trim()) {
    throw new Error("Response is missing valid accessToken");
  }

  if (typeof res.refreshToken !== "string" || !res.refreshToken.trim()) {
    throw new Error("Response is missing valid refreshToken");
  }

  if (!res.user || typeof res.user !== "object") {
    throw new Error("Response is missing valid user object");
  }

  const user = res.user as Record<string, unknown>;

  if (typeof user.id !== "string" || !user.id.trim()) {
    throw new Error("Response user is missing valid id");
  }

  if (typeof user.email !== "string" || !user.email.trim()) {
    throw new Error("Response user is missing valid email");
  }

  const localUser: LocalMobileUser = {
    id: user.id.trim(),
    email: user.email.trim(),
    name: typeof user.name === "string" ? user.name : null,
  };

  return {
    accessToken: res.accessToken,
    refreshToken: res.refreshToken,
    expiresAt: typeof res.expiresAt === "string" ? res.expiresAt : undefined,
    refreshExpiresAt: typeof res.refreshExpiresAt === "string" ? res.refreshExpiresAt : undefined,
    user: localUser,
  };
}

/**
 * Mobile authentication client.
 * POSTs JSON credentials to the explicit remote base URL plus `/api/mobile/auth/login`
 * and validates the response shape before returning the session data.
 * Does not store credentials or password in storage/memory.
 */
export async function login(
  credentials: MobileLoginCredentials,
  baseUrl: string = getMobileApiBaseUrl()
): Promise<MobileAuthLoginResponse> {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, "");
  const endpoint = `${normalizedBase}/api/mobile/auth/login`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      email: credentials.email,
      password: credentials.password,
      ...(credentials.deviceLabel ? { deviceLabel: credentials.deviceLabel } : {}),
    }),
  });

  if (!response.ok) {
    let errorMessage = `Login failed with status ${response.status}`;
    try {
      const errorBody = await response.json();
      if (errorBody && typeof errorBody.error === "string") {
        errorMessage = errorBody.error;
      }
    } catch {
      // Ignore JSON parse error on non-JSON error response
    }
    throw new Error(errorMessage);
  }

  const data = await response.json();
  return validateMobileAuthResponse(data);
}

export const mobileAuthClient = {
  login,
  getMobileApiBaseUrl,
  validateMobileAuthResponse,
};
