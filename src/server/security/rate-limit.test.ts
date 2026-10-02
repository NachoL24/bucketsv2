import { describe, expect, it } from "vitest";

import { FixedWindowRateLimiter } from "./rate-limit";

describe("FixedWindowRateLimiter", () => {
  it("limits a key within a fixed window and reports a retry time", () => {
    let now = 1_000;
    const limiter = new FixedWindowRateLimiter({ limit: 2, windowMs: 10_000, now: () => now });

    expect(limiter.consume("ip:account")).toEqual({ allowed: true });
    expect(limiter.consume("ip:account")).toEqual({ allowed: true });
    expect(limiter.consume("ip:account")).toEqual({ allowed: false, retryAfterSeconds: 9 });

    now = 11_000;
    expect(limiter.consume("ip:account")).toEqual({ allowed: true });
  });

  it("keeps rate-limit keys independent", () => {
    const limiter = new FixedWindowRateLimiter({ limit: 1, windowMs: 60_000, now: () => 5_000 });

    expect(limiter.consume("first")).toEqual({ allowed: true });
    expect(limiter.consume("second")).toEqual({ allowed: true });
    expect(limiter.consume("first")).toEqual({ allowed: false, retryAfterSeconds: 55 });
  });

  it("cleans up expired entries to bound retained memory", () => {
    let now = 0;
    const limiter = new FixedWindowRateLimiter({ limit: 1, windowMs: 1_000, now: () => now, maxEntries: 2 });

    limiter.consume("first");
    limiter.consume("second");
    now = 1_000;
    limiter.consume("third");

    expect(limiter.size).toBe(1);
  });
});
