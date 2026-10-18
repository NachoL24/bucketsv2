import { createHash } from "node:crypto";


const REFRESH_TOKEN_PATTERN = /^bkt_mobile_rt_[A-Za-z0-9_-]{43}$/;
const INVALID_REFRESH_TOKEN_BUCKET = "invalid-refresh-token";

export function isWellFormedRefreshToken(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && REFRESH_TOKEN_PATTERN.test(value);
}

/**
 * Hashing keeps raw refresh credentials out of downstream rate-limit identities.
 * Malformed values share one bucket rather than creating attacker-chosen keys.
 */
export function refreshRateLimitKey(refreshToken: unknown): string {
  if (!isWellFormedRefreshToken(refreshToken)) return INVALID_REFRESH_TOKEN_BUCKET;
  return createHash("sha256").update(refreshToken).digest("hex");
}
