import { describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import {
  handleMobileAuthOptions,
  isAllowedMobileAuthOrigin,
  MOBILE_AUTH_ALLOWED_ORIGIN,
  withMobileAuthCors,
} from "./cors";

describe("Mobile Auth CORS Helper Functions", () => {
  describe("MOBILE_AUTH_ALLOWED_ORIGIN", () => {
    it("is strictly https://localhost", () => {
      expect(MOBILE_AUTH_ALLOWED_ORIGIN).toBe("https://localhost");
    });
  });

  describe("isAllowedMobileAuthOrigin", () => {
    it("accepts exactly https://localhost", () => {
      expect(isAllowedMobileAuthOrigin("https://localhost")).toBe(true);
    });

    it.each([
      "http://localhost",
      "http://localhost:3000",
      "https://localhost:3000",
      "https://buckets-staging.zaosx.com",
      "https://evil.com",
      null,
      "",
    ])("rejects non-matching origin: %s", (origin) => {
      expect(isAllowedMobileAuthOrigin(origin)).toBe(false);
    });
  });

  describe("handleMobileAuthOptions", () => {
    it("returns 204 with Access-Control-Allow-Headers containing Content-Type and Authorization for allowed origin", () => {
      const request = new Request("http://localhost/api/mobile/auth/logout", {
        method: "OPTIONS",
        headers: {
          origin: "https://localhost",
          "access-control-request-headers": "authorization, content-type",
        },
      });

      const response = handleMobileAuthOptions(request);

      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe("https://localhost");
      expect(response.headers.get("access-control-allow-methods")).toMatch(/\bPOST\b/);
      expect(response.headers.get("vary")).toBe("Origin");

      const allowHeaders = response.headers.get("access-control-allow-headers")?.toLowerCase();
      expect(allowHeaders).toContain("content-type");
      expect(allowHeaders).toContain("authorization");
    });

    it("returns 204 without CORS headers for foreign origin", () => {
      const request = new Request("http://localhost/api/mobile/auth/refresh", {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.com",
        },
      });

      const response = handleMobileAuthOptions(request);

      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  describe("withMobileAuthCors", () => {
    it("adds Access-Control-Allow-Origin and Vary: Origin for allowed origin", () => {
      const request = new Request("http://localhost/api/mobile/auth/refresh", {
        headers: { origin: "https://localhost" },
      });
      const original = NextResponse.json({ ok: true });

      const result = withMobileAuthCors(request, original);

      expect(result.headers.get("access-control-allow-origin")).toBe("https://localhost");
      expect(result.headers.get("vary")?.toLowerCase()).toContain("origin");
    });

    it("does not modify CORS headers for foreign origin", () => {
      const request = new Request("http://localhost/api/mobile/auth/refresh", {
        headers: { origin: "https://evil.com" },
      });
      const original = NextResponse.json({ ok: true });

      const result = withMobileAuthCors(request, original);

      expect(result.headers.get("access-control-allow-origin")).toBeNull();
    });
  });
});
