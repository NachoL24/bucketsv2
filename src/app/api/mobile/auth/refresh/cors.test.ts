import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { resetDb } from "@/test/reset-db";
import { resetMobileAuthRateLimitersForTests } from "../rate-limit";
import { POST as login } from "../login/route";
import * as refreshRoute from "./route";

const ALLOWED_ORIGIN = "https://localhost";
const FOREIGN_ORIGIN = "https://evil.com";

async function loginForRefreshToken() {
  const response = await login(
    new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "mobile@buckets.app",
        password: "password123",
        deviceLabel: "Android Device",
      }),
    })
  );
  return (await response.json() as { refreshToken: string }).refreshToken;
}

describe("CORS behavior for Capacitor Android static shell (/api/mobile/auth/refresh)", () => {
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

  const getOptionsHandler = () => {
    const handler = (refreshRoute as Record<string, unknown>).OPTIONS;
    if (typeof handler !== "function") {
      throw new Error("OPTIONS handler is not exported by /api/mobile/auth/refresh/route");
    }
    return handler as (request: Request) => Promise<Response> | Response;
  };

  describe("Preflight (OPTIONS)", () => {
    it("returns 204 and required CORS headers for allowed Origin https://localhost with Content-Type header request", async () => {
      const request = new Request("http://localhost/api/mobile/auth/refresh", {
        method: "OPTIONS",
        headers: {
          origin: ALLOWED_ORIGIN,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });

      const options = getOptionsHandler();
      const response = await options(request);

      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);

      const allowMethods = response.headers.get("access-control-allow-methods");
      expect(allowMethods).not.toBeNull();
      expect(allowMethods).toMatch(/\bPOST\b/);

      const allowHeaders = response.headers.get("access-control-allow-headers");
      expect(allowHeaders).not.toBeNull();
      expect(allowHeaders?.toLowerCase()).toContain("content-type");
    });

    it("does not grant CORS for foreign Origin", async () => {
      const request = new Request("http://localhost/api/mobile/auth/refresh", {
        method: "OPTIONS",
        headers: {
          origin: FOREIGN_ORIGIN,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });

      const options = getOptionsHandler();
      const response = await options(request);

      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  describe("Actual requests (POST)", () => {
    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on successful refresh", async () => {
      const refreshToken = await loginForRefreshToken();

      const response = await refreshRoute.POST(
        new Request("http://localhost/api/mobile/auth/refresh", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ALLOWED_ORIGIN,
          },
          body: JSON.stringify({ refreshToken }),
        })
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on rejected refresh (400)", async () => {
      const response = await refreshRoute.POST(
        new Request("http://localhost/api/mobile/auth/refresh", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ALLOWED_ORIGIN,
          },
          body: JSON.stringify({ refreshToken: `bkt_mobile_rt_${"a".repeat(64)}` }),
        })
      );

      expect(response.status).toBe(400);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("does not return Access-Control-Allow-Origin for foreign Origin", async () => {
      const refreshToken = await loginForRefreshToken();

      const response = await refreshRoute.POST(
        new Request("http://localhost/api/mobile/auth/refresh", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: FOREIGN_ORIGIN,
          },
          body: JSON.stringify({ refreshToken }),
        })
      );

      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });
});
