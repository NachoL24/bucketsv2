import { describe, expect, it } from "vitest";

import { refreshRateLimitKey } from "./rate-limit";

describe("mobile auth rate-limit identities", () => {
  it("hashes well-formed refresh tokens instead of retaining their raw value", () => {
    const token = `bkt_mobile_rt_${"a".repeat(43)}`;

    expect(refreshRateLimitKey(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(refreshRateLimitKey(token)).not.toBe(token);
    expect(refreshRateLimitKey(token)).not.toBe(refreshRateLimitKey(`bkt_mobile_rt_${"b".repeat(43)}`));
  });

  it("uses one fixed bucket for malformed refresh tokens", () => {
    expect(refreshRateLimitKey("invalid")).toBe(refreshRateLimitKey(null));
  });
});
