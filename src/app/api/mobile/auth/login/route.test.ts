import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { resetDb } from "@/test/reset-db";
import { POST } from "./route";

describe("POST /api/mobile/auth/login", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  beforeEach(async () => {
    await resetDb();
    await db.user.create({
      data: {
        email: "mobile@buckets.app",
        passwordHash: await hashPassword("password123"),
        timezone: "America/Argentina/Buenos_Aires",
      },
    });
  });

  it("rejects invalid credentials", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "wrong-password" }),
    }));
    expect(response.status).toBe(401);
  });

  it("rejects an unverified gateway without checking a user's credentials", async () => {
    vi.stubEnv("AUTH_RATE_LIMIT_PROXY_SECRET", "test-only-gateway-proof-at-least-32-characters");
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://localhost", "x-forwarded-for": "192.0.2.1" },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "password123" }),
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://localhost");
    expect(await db.mobileRefreshSession.count()).toBe(0);
    await expect(response.json()).resolves.toEqual({ error: "Temporarily unavailable" });
  });

  it.each([null, [], "not-an-object", 42, true])("rejects non-object JSON payloads: %j", async (body) => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid request" });
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid request" });
  });

  it("rejects a body whose declared content length exceeds 16 KB before reading it", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(16 * 1024 + 1),
      },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "password123" }),
    }));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "Request body too large" });
  });

  it("rejects an oversized unknown property despite a lying Content-Length", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "1" },
      body: JSON.stringify({
        email: "mobile@buckets.app",
        password: "password123",
        ignored: "x".repeat(16 * 1024),
      }),
    }));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "Request body too large" });
  });

  it.each([
    { email: "a".repeat(255), password: "password123" },
    { email: "mobile@buckets.app", password: "" },
    { email: "mobile@buckets.app", password: "p".repeat(1025) },
    { email: "mobile@buckets.app", password: "password123", deviceLabel: "d".repeat(129) },
  ])("rejects oversized or empty login fields", async (body) => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid request" });
  });

  it("normalizes the email and device label", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "  MOBILE@BUCKETS.APP  ",
        password: "password123",
        deviceLabel: "  iPhone  ",
      }),
    }));

    expect(response.status).toBe(200);
    expect((await db.mobileRefreshSession.findFirstOrThrow()).deviceLabel).toBe("iPhone");
  });

  it("uses a shared fallback quota without trusting client-controlled IP headers", async () => {
    const request = (headers: HeadersInit = {}) => new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ email: "  MOBILE@BUCKETS.APP  ", password: "wrong-password" }),
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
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

  it("issues independent mobile session tokens without creating an API key", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "password123", deviceLabel: "iPhone" }),
    }));
    expect(response.status).toBe(200);
    const data = await response.json() as {
      accessToken: string;
      refreshToken: string;
      expiresAt: string;
      refreshExpiresAt: string;
      user: { email: string };
    };
    expect(data.accessToken).toBeTypeOf("string");
    expect(data.refreshToken).toBeTypeOf("string");
    expect(data.accessToken).not.toBe(data.refreshToken);
    expect(new Date(data.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(data.refreshExpiresAt).getTime()).toBeGreaterThan(new Date(data.expiresAt).getTime());
    expect(data.user.email).toBe("mobile@buckets.app");
    expect(await db.apiKey.count()).toBe(0);
    const storedSession = await db.mobileRefreshSession.findFirstOrThrow();
    expect(storedSession.deviceLabel).toBe("iPhone");
  });
});
