export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

type RateLimitOptions = {
  limit: number;
  windowMs: number;
  now?: () => number;
  maxEntries?: number;
};

type Entry = { count: number; expiresAt: number };

/**
 * Process-local fixed-window limiter. This staging deployment is one
 * self-hosted instance; multi-instance production must use a shared limiter.
 */
export class FixedWindowRateLimiter {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(private readonly options: RateLimitOptions) {
    if (!Number.isInteger(options.limit) || options.limit < 1) throw new Error("limit must be a positive integer");
    if (!Number.isFinite(options.windowMs) || options.windowMs < 1) throw new Error("windowMs must be positive");
    if (options.maxEntries !== undefined && (!Number.isInteger(options.maxEntries) || options.maxEntries < 1)) {
      throw new Error("maxEntries must be a positive integer");
    }
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? 10_000;
  }

  get size() {
    return this.entries.size;
  }

  consume(key: string): RateLimitResult {
    const now = this.now();
    this.cleanup(now);
    const windowStart = Math.floor(now / this.options.windowMs) * this.options.windowMs;
    const expiresAt = windowStart + this.options.windowMs;
    const entry = this.entries.get(key);

    if (entry && entry.expiresAt === expiresAt) {
      if (entry.count >= this.options.limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1_000)) };
      }
      entry.count += 1;
      return { allowed: true };
    }

    this.makeRoom();
    this.entries.set(key, { count: 1, expiresAt });
    return { allowed: true };
  }

  reset() {
    this.entries.clear();
  }

  private cleanup(now: number) {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  private makeRoom() {
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) return;
      this.entries.delete(oldestKey);
    }
  }
}
