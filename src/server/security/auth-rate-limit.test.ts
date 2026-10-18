import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { db } from "@/server/db";
import { logger } from "@/lib/logger";
import { checkAuthRateLimit, trustedAuthSource } from "./auth-rate-limit";
import { SharedRateLimiter } from "./shared-rate-limit";

const secret = "test-only-gateway-secret-not-for-deployment";
const headers = (ip: string) => new Headers({ "x-buckets-proxy-secret": secret, "x-buckets-client-ip": ip });
const key = (value: string) => createHash("sha256").update(value).digest("hex");

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "test-only-persistent-rate-limit-hmac-secret");
  vi.stubEnv("AUTH_RATE_LIMIT_PROXY_SECRET", secret);
  await db.authRateLimit.deleteMany();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("shared auth counters", () => {
  it("allows exactly the quota across concurrent instances and a restarted client", async () => {
    const other = new PrismaClient();
    try {
      const first = new SharedRateLimiter(db);
      const second = new SharedRateLimiter(other);
      const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? first : second).consume(key("concurrent"), 5, 86_400_000)));
      expect(results.filter((result) => result.allowed)).toHaveLength(5);
      expect(await new SharedRateLimiter(db).consume(key("concurrent"), 5, 86_400_000)).toMatchObject({ allowed: false });
      expect((await db.authRateLimit.findUniqueOrThrow({ where: { keyHash: key("concurrent") } })).attempts).toBe(6);
    } finally { await other.$disconnect(); }
  });

  it("resets expired counters using the database clock and removes only old entries", async () => {
    await db.authRateLimit.createMany({ data: [
      { keyHash: key("expired"), attempts: 99, expiresAt: new Date(0) },
      { keyHash: key("old"), attempts: 1, expiresAt: new Date(0) },
    ] });
    const limiter = new SharedRateLimiter(db);
    expect(await limiter.consume(key("expired"), 2, 60_000)).toEqual({ allowed: true });
    await limiter.cleanup();
    expect(await db.authRateLimit.count()).toBe(1);
    expect((await db.authRateLimit.findFirstOrThrow()).keyHash).toBe(key("expired"));
  });

  it("limits a source/account pair without locking the account for another source", async () => {
    for (let i = 0; i < 5; i++) expect(await checkAuthRateLimit("login", headers("192.0.2.1"), "owner@example.com")).toEqual({ allowed: true });
    expect(await checkAuthRateLimit("login", headers("192.0.2.1"), "owner@example.com")).toMatchObject({ allowed: false, reason: "limited" });
    expect(await checkAuthRateLimit("login", headers("192.0.2.2"), "owner@example.com")).toEqual({ allowed: true });
    expect(await checkAuthRateLimit("login", headers("192.0.2.1"), "other@example.com")).toEqual({ allowed: true });
    const stored = JSON.stringify(await db.authRateLimit.findMany());
    expect(stored).not.toContain("example.com");
    expect(stored).not.toContain("192.0.2");
  });

  it("bounds account rotation by source and source rotation by the global quota", async () => {
    for (let i = 0; i < 30; i++) expect((await checkAuthRateLimit("login", headers("192.0.2.1"), `account${i}`)).allowed).toBe(true);
    expect(await checkAuthRateLimit("login", headers("192.0.2.1"), "new-account")).toMatchObject({ allowed: false });
    // Global bucket is deliberately independent from any IP/account combination.
    await db.authRateLimit.updateMany({ data: { attempts: 300 } });
    expect(await checkAuthRateLimit("login", headers("192.0.2.99"), "another")).toMatchObject({ allowed: false });
  });

  it("fails closed on a DB failure and emits no credential, account or header data", async () => {
    vi.spyOn(db, "$queryRaw").mockRejectedValue(new Error("sensitive SQL/token text"));
    const log = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    expect(await checkAuthRateLimit("refresh", headers("192.0.2.1"), "secret-token")).toEqual({ allowed: false, reason: "unavailable", retryAfterSeconds: 30 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({ event: "auth_rate_limit", action: "refresh", outcome: "unavailable" });
  });
});

describe("gateway authentication", () => {
  it("ignores forwarded headers when no gateway is configured", () => {
    vi.stubEnv("AUTH_RATE_LIMIT_PROXY_SECRET", "");
    expect(trustedAuthSource(new Headers({ "cf-connecting-ip": "192.0.2.1", "x-forwarded-for": "192.0.2.2", "x-buckets-client-ip": "192.0.2.3" }))).toBeNull();
  });
  it.each(["", "wrong-secret"])("rejects a direct request with gateway proof %j", (proof) => {
    expect(() => trustedAuthSource(new Headers({ "x-buckets-proxy-secret": proof, "x-buckets-client-ip": "192.0.2.1" }))).toThrow();
  });
  it.each(["192.0.2.1, 192.0.2.2", "unknown", "192.0.2.0/24", "fe80::1%eth0"])("rejects an ambiguous or invalid source %s", (ip) => {
    expect(() => trustedAuthSource(headers(ip))).toThrow();
  });
  it("normalizes IPv6 representations, aggregates /64, and maps IPv4 aliases", () => {
    expect(trustedAuthSource(headers("2001:0db8:0001:0002::1"))).toBe("2001:db8:1:2::/64");
    expect(trustedAuthSource(headers("2001:db8:1:2::ffff"))).toBe("2001:db8:1:2::/64");
    expect(trustedAuthSource(headers("::ffff:192.0.2.1"))).toBe("192.0.2.1");
    expect(trustedAuthSource(headers("::ffff:0:192.0.2.1"))).toBe("0:0:0:0::/64");
  });
});
