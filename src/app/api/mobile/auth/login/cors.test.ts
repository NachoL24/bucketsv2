import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { resetDb } from "@/test/reset-db";
import { resetMobileAuthRateLimitersForTests } from "../rate-limit";
import * as loginRoute from "./route";

const ALLOWED_ORIGIN = "https://localhost";
const FOREIGN_ORIGIN = "https://evil.com";

describe("CORS behavior for Capacitor Android static shell (/api/mobile/auth/login)", () => {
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
    const handler = (loginRoute as Record<string, unknown>).OPTIONS;
    if (typeof handler !== "function") {
      throw new Error("OPTIONS handler is not exported by /api/mobile/auth/login/route");
    }
    return handler as (request: Request) => Promise<Response> | Response;
  };

  describe("Preflight (OPTIONS)", () => {
    it("returns 204 and required CORS headers for allowed Origin https://localhost", async () => {
      const request = new Request("http://localhost/api/mobile/auth/login", {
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
      const request = new Request("http://localhost/api/mobile/auth/login", {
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
    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on successful login", async () => {
      const response = await loginRoute.POST(
        new Request("http://localhost/api/mobile/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ALLOWED_ORIGIN,
          },
          body: JSON.stringify({ email: "mobile@buckets.app", password: "password123" }),
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on failed credentials", async () => {
      const response = await loginRoute.POST(
        new Request("http://localhost/api/mobile/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ALLOWED_ORIGIN,
          },
          body: JSON.stringify({ email: "mobile@buckets.app", password: "wrong-password" }),
        }),
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("does not return Access-Control-Allow-Origin for foreign Origin", async () => {
      const response = await loginRoute.POST(
        new Request("http://localhost/api/mobile/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: FOREIGN_ORIGIN,
          },
          body: JSON.stringify({ email: "mobile@buckets.app", password: "password123" }),
        }),
      );

      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });
});
