import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { db } from "@/server/db";
import { logger } from "@/lib/logger";
import { SharedRateLimiter } from "./shared-rate-limit";

export type AuthRateLimitAction = "login" | "refresh" | "google-link" | "oauth-token" | "oauth-revoke";
export type AuthRateLimitDecision = { allowed: true } |
  { allowed: false; retryAfterSeconds: number; reason: "limited" | "unavailable" };
const windowMs = 15 * 60 * 1000;
const policies = {
  login: { global: 300, source: 30, identity: 5, untrusted: 5 },
  refresh: { global: 3000, source: 120, identity: 10, untrusted: 100 },
  "google-link": { global: 100, source: 15, identity: 5, untrusted: 5 },
  "oauth-token": { global: 3000, source: 120, identity: 20, untrusted: 100 },
  "oauth-revoke": { global: 1000, source: 60, identity: 20, untrusted: 100 },
} as const;

/** Ignore all forwarded headers unless a configured gateway authenticates itself. */
export function trustedAuthSource(headers: Headers): string | null {
  const secret = process.env.AUTH_RATE_LIMIT_PROXY_SECRET;
  if (!secret) return null;
  const supplied = headers.get("x-buckets-proxy-secret") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (secret.length < 32 || !timingSafeEqual(digest(secret), digest(supplied))) {
    throw new Error("Unverified authentication gateway");
  }
  const ip = headers.get("x-buckets-client-ip") ?? "";
  const version = isIP(ip);
  if (!version) throw new Error("Invalid authentication source");
  if (version === 4) return ip;
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  // IPv4-mapped IPv6 must share the IPv4 quota.
  const mappedParts = canonical.startsWith("::ffff:") ? canonical.slice(7).split(":") : [];
  if (mappedParts.length === 2) {
    const parts = mappedParts.map((part) => parseInt(part, 16));
    return `${parts[0] >> 8}.${parts[0] & 255}.${parts[1] >> 8}.${parts[1] & 255}`;
  }
  const [left, right] = canonical.split("::");
  const first = left ? left.split(":") : [];
  const last = right ? right.split(":") : [];
  const expanded = right === undefined ? first : [...first, ...Array(8 - first.length - last.length).fill("0"), ...last];
  return `${expanded.slice(0, 4).join(":")}::/64`;
}

export async function checkAuthRateLimit(
  action: AuthRateLimitAction,
  headers: Headers,
  identifier?: string,
): Promise<AuthRateLimitDecision> {
  try {
    const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
    if (!secret) throw new Error("Authentication secret unavailable");
    const source = trustedAuthSource(headers);
    const policy = policies[action];
    const hash = (parts: string[]) => createHmac("sha256", secret).update(JSON.stringify(["auth-limit:v1", ...parts])).digest("hex");
    const limiter = new SharedRateLimiter(db);
    const buckets: [string[], number][] = [
      [[action, "global"], policy.global],
      [[action, "source", source ?? "untrusted"], source ? policy.source : policy.untrusted],
    ];
    // Pair the account with its verified source; never lock an email for everyone.
    if (identifier && source) buckets.push([[action, "identity", source, identifier], policy.identity]);
    // A refresh credential is high entropy and safe to limit even without an IP.
    if (identifier && action === "refresh") buckets.push([[action, "credential", identifier], policy.identity]);
    for (const [parts, limit] of buckets) {
      const result = await limiter.consume(hash(parts), limit, windowMs);
      if (!result.allowed) {
        logger.warn({ event: "auth_rate_limit", action, outcome: "limited", scope: parts[1] });
        return { ...result, reason: "limited" };
      }
    }
    // No detached promise or process-local timer; a bounded cleanup is part of the request.
    await limiter.cleanup();
    return { allowed: true };
  } catch {
    // Never fail open or log the DB error, headers, account, IP, or token.
    logger.warn({ event: "auth_rate_limit", action, outcome: "unavailable" });
    return { allowed: false, reason: "unavailable", retryAfterSeconds: 30 };
  }
}
