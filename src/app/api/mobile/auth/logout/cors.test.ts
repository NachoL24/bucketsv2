import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { issueMobileSession } from "@/server/auth/mobile-sessions";
import { resetDb } from "@/test/reset-db";
import * as logoutRoute from "./route";

const ALLOWED_ORIGIN = "https://localhost";
const FOREIGN_ORIGIN = "https://evil.com";

describe("CORS behavior for Capacitor Android static shell (/api/mobile/auth/logout)", () => {
  beforeEach(async () => {
    await resetDb();
  });

  const getOptionsHandler = () => {
    const handler = (logoutRoute as Record<string, unknown>).OPTIONS;
    if (typeof handler !== "function") {
      throw new Error("OPTIONS handler is not exported by /api/mobile/auth/logout/route");
    }
    return handler as (request: Request) => Promise<Response> | Response;
  };

  describe("Preflight (OPTIONS)", () => {
    it("returns 204 and required CORS headers for allowed Origin https://localhost with Authorization header request", async () => {
      const request = new Request("http://localhost/api/mobile/auth/logout", {
        method: "OPTIONS",
        headers: {
          origin: ALLOWED_ORIGIN,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization",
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
      expect(allowHeaders?.toLowerCase()).toContain("authorization");
    });

    it("does not grant CORS for foreign Origin", async () => {
      const request = new Request("http://localhost/api/mobile/auth/logout", {
        method: "OPTIONS",
        headers: {
          origin: FOREIGN_ORIGIN,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization",
        },
      });

      const options = getOptionsHandler();
      const response = await options(request);

      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  describe("Actual requests (POST)", () => {
    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on successful logout (204)", async () => {
      const user = await db.user.create({
        data: {
          email: "logout-cors@buckets.app",
          passwordHash: await hashPassword("password123"),
          timezone: "America/Argentina/Buenos_Aires",
        },
      });
      const session = await issueMobileSession(db, user.id, "Android Device");

      const response = await logoutRoute.POST(
        new Request("http://localhost/api/mobile/auth/logout", {
          method: "POST",
          headers: {
            authorization: `Bearer ${session.accessToken}`,
            origin: ALLOWED_ORIGIN,
          },
        })
      );

      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("includes Access-Control-Allow-Origin and Vary: Origin for allowed Origin on unauthenticated logout (401)", async () => {
      const response = await logoutRoute.POST(
        new Request("http://localhost/api/mobile/auth/logout", {
          method: "POST",
          headers: {
            authorization: "Bearer bkt_mobile_at_invalid",
            origin: ALLOWED_ORIGIN,
          },
        })
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(response.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("does not return Access-Control-Allow-Origin for foreign Origin", async () => {
      const user = await db.user.create({
        data: {
          email: "logout-cors-foreign@buckets.app",
          passwordHash: await hashPassword("password123"),
          timezone: "America/Argentina/Buenos_Aires",
        },
      });
      const session = await issueMobileSession(db, user.id, "Android Device");

      const response = await logoutRoute.POST(
        new Request("http://localhost/api/mobile/auth/logout", {
          method: "POST",
          headers: {
            authorization: `Bearer ${session.accessToken}`,
            origin: FOREIGN_ORIGIN,
          },
        })
      );

      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });
});
