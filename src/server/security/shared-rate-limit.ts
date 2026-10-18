import type { PrismaClient } from "@prisma/client";
import type { RateLimitResult } from "./rate-limit";

/** PostgreSQL is the clock and atomic counter for every application instance. */
export class SharedRateLimiter {
  constructor(private readonly database: Pick<PrismaClient, "$queryRaw" | "$executeRaw">) {}

  async consume(keyHash: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    if (!/^[a-f0-9]{64}$/.test(keyHash) || !Number.isSafeInteger(limit) || limit < 1 ||
      !Number.isSafeInteger(windowMs) || windowMs < 1) throw new Error("Invalid rate-limit policy");
    const [row] = await this.database.$queryRaw<{ attempts: number; retryAfterSeconds: number }[]>`
      INSERT INTO auth_rate_limits (key_hash, attempts, expires_at)
      VALUES (${keyHash}, 1,
        to_timestamp(floor(extract(epoch FROM statement_timestamp()) * 1000 / ${windowMs}) * ${windowMs} / 1000)
        + ${windowMs} * interval '1 millisecond')
      ON CONFLICT (key_hash) DO UPDATE SET
        attempts = CASE WHEN auth_rate_limits.expires_at <= statement_timestamp() THEN 1
          ELSE LEAST(auth_rate_limits.attempts + 1, ${limit + 1}) END,
        expires_at = CASE WHEN auth_rate_limits.expires_at <= statement_timestamp()
          THEN EXCLUDED.expires_at ELSE auth_rate_limits.expires_at END
      RETURNING attempts,
        GREATEST(1, ceil(extract(epoch FROM (expires_at - statement_timestamp()))))::integer AS "retryAfterSeconds"
    `;
    if (!row) throw new Error("Rate-limit counter unavailable");
    return row.attempts <= limit ? { allowed: true } : { allowed: false, retryAfterSeconds: row.retryAfterSeconds };
  }

  async cleanup() {
    // Bounded work; the index avoids scanning all active counters.
    await this.database.$executeRaw`
      DELETE FROM auth_rate_limits WHERE key_hash IN (
        SELECT key_hash FROM auth_rate_limits
        WHERE expires_at < statement_timestamp() - interval '1 day'
        ORDER BY expires_at LIMIT 1000
      )
    `;
  }
}
