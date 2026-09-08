import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { validateMobileAccessToken } from "@/server/auth/mobile-sessions";
import { resetDb } from "@/test/reset-db";
import { resetMobileAuthRateLimitersForTests } from "../rate-limit";
import { POST as login } from "../login/route";
import { POST } from "./route";

async function loginForRefreshToken() {
  const response = await login(new Request("http://localhost/api/mobile/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "mobile@buckets.app", password: "password123", deviceLabel: "iPhone" }),
  }));
  return (await response.json() as { refreshToken: string }).refreshToken;
}

describe("POST /api/mobile/auth/refresh", () => {
  beforeEach(async () => {
    resetMobileAuthRateLimitersForTests();
    await resetDb();
    await db.user.create({
      data: {
        email: "mobile@buckets.app",
        passwordHash: await hashPassword("password123"),
        timezone: "America/Argentina/Buenos_Aires",
      },
    });
  });

  it("rotates a valid refresh token and records the rotation", async () => {
    const refreshToken = await loginForRefreshToken();
    const response = await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }));

    expect(response.status).toBe(200);
    const data = await response.json() as { accessToken: string; refreshToken: string; expiresAt: string; refreshExpiresAt: string };
    expect(data.accessToken).toBeTypeOf("string");
    expect(data.refreshToken).toBeTypeOf("string");
    expect(data.refreshToken).not.toBe(refreshToken);
    expect(new Date(data.refreshExpiresAt).getTime()).toBeGreaterThan(new Date(data.expiresAt).getTime());
    expect(await db.mobileRefreshSession.count({ where: { revokedAt: { not: null }, rotatedAt: { not: null } } })).toBe(1);
    expect(await db.mobileRefreshSession.count()).toBe(2);
    const [original, descendant] = await db.mobileRefreshSession.findMany({ orderBy: { createdAt: "asc" } });
    expect(descendant).toMatchObject({ familyId: original.familyId, parentSessionId: original.id });
  });

  it("rejects a replayed refresh token", async () => {
    const refreshToken = await loginForRefreshToken();
    await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }));

    const replay = await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }));
    expect(replay.status).toBe(401);
  });

  it.each([
    ["attacker first, user second", "attacker", "user"],
    ["user first, attacker second", "user", "attacker"],
  ])("revokes the whole refresh family when the original token is replayed (%s)", async (_description, firstActor, secondActor) => {
    const originalRefreshToken = await loginForRefreshToken();
    const refresh = async (refreshToken: string) => POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    }));

    const first = await refresh(originalRefreshToken);
    expect(first.status, firstActor).toBe(200);
    const latest = await first.json() as { accessToken: string; refreshToken: string };

    const replay = await refresh(originalRefreshToken);
    expect(replay.status, secondActor).toBe(401);
    await expect(replay.json()).resolves.toEqual({ error: "Invalid credentials" });
    await expect(validateMobileAccessToken(db, latest.accessToken)).resolves.toBeNull();
    expect((await refresh(latest.refreshToken)).status).toBe(401);
  });

  it.each([null, [], "not-an-object", 42, true])("rejects non-object JSON payloads: %j", async (body) => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid request" });
  });

  it("rejects an oversized JSON array body", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Array.from({ length: 9_000 }, () => "x")),
    }));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "Request body too large" });
  });

  it.each([
    { refreshToken: "bkt_mobile_rt_" + "a".repeat(500) },
    { refreshToken: "not-a-mobile-refresh-token" },
    { refreshToken: "bkt_mobile_rt_invalid*characters" },
  ])("rejects oversized or malformed refresh tokens", async (body) => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid request" });
  });

  it("rate limits refresh attempts by token hash, ignoring client-controlled IP headers", async () => {
    const request = (headers: HeadersInit = {}) => new Request("http://localhost/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ refreshToken: `bkt_mobile_rt_${"a".repeat(43)}` }),
    });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await POST(request({
        "cf-connecting-ip": `203.0.113.${attempt + 1}`,
        "x-forwarded-for": `198.51.100.${attempt + 1}`,
      }))).status).toBe(401);
    }
    const limited = await POST(request({ "cf-connecting-ip": "2001:db8::1", "x-forwarded-for": "203.0.113.99" }));

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toMatch(/^[1-9]\d*$/);
    await expect(limited.json()).resolves.toEqual({ error: "Too many requests" });
  });
});
