import { createHash } from "node:crypto";

import { FixedWindowRateLimiter } from "@/server/security/rate-limit";

const WINDOW_MS = 15 * 60 * 1_000;

export const loginRateLimiter = new FixedWindowRateLimiter({ limit: 5, windowMs: WINDOW_MS });
export const refreshRateLimiter = new FixedWindowRateLimiter({ limit: 10, windowMs: WINDOW_MS });

const REFRESH_TOKEN_PATTERN = /^bkt_mobile_rt_[A-Za-z0-9_-]{43}$/;
const INVALID_REFRESH_TOKEN_BUCKET = "invalid-refresh-token";

export function isWellFormedRefreshToken(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && REFRESH_TOKEN_PATTERN.test(value);
}

/**
 * The origin is directly reachable, so all request IP headers are
 * client-controlled and deliberately ignored. Hashing keeps valid raw tokens
 * out of the bounded in-memory limiter; malformed values share one bucket.
 */
export function refreshRateLimitKey(refreshToken: unknown): string {
  if (!isWellFormedRefreshToken(refreshToken)) return INVALID_REFRESH_TOKEN_BUCKET;
  return createHash("sha256").update(refreshToken).digest("hex");
}

export function resetMobileAuthRateLimitersForTests() {
  loginRateLimiter.reset();
  refreshRateLimiter.reset();
}
