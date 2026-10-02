import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getMobileApiBaseUrl,
  login,
  validateMobileAuthResponse,
} from "./auth-client";

describe("Mobile Auth Client Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("getMobileApiBaseUrl", () => {
    it("rejects when build-time mobile API base URL is absent (no fallback host)", () => {
      delete process.env.VITE_MOBILE_API_BASE_URL;
      delete import.meta.env.VITE_MOBILE_API_BASE_URL;
      expect(() => getMobileApiBaseUrl()).toThrow(/VITE_MOBILE_API_BASE_URL/i);
    });

    it("rejects when explicit runtime mobile API base URL is empty or whitespace", () => {
      delete process.env.VITE_MOBILE_API_BASE_URL;
      delete import.meta.env.VITE_MOBILE_API_BASE_URL;
      expect(() => getMobileApiBaseUrl("   ")).toThrow(/VITE_MOBILE_API_BASE_URL/i);
    });

    it("rejects malformed URLs from both env and explicit argument", () => {
      const malformedUrls = ["not-a-valid-url", "://missing-scheme", "/relative/path", "https://"];
      for (const url of malformedUrls) {
        expect(() => getMobileApiBaseUrl(url)).toThrow(/HTTPS|url/i);

        vi.stubEnv("VITE_MOBILE_API_BASE_URL", url);
        expect(() => getMobileApiBaseUrl()).toThrow(/HTTPS|url/i);
      }
    });

    it("rejects non-HTTPS URLs from both env and explicit argument", () => {
      const nonHttpsUrls = ["http://api.mobile.example.com", "ftp://api.mobile.example.com", "ws://api.mobile.example.com"];
      for (const url of nonHttpsUrls) {
        expect(() => getMobileApiBaseUrl(url)).toThrow(/HTTPS/i);

        vi.stubEnv("VITE_MOBILE_API_BASE_URL", url);
        expect(() => getMobileApiBaseUrl()).toThrow(/HTTPS/i);
      }
    });

    it("rejects URLs containing embedded credentials from both env and explicit argument", () => {
      const urlsWithCredentials = [
        "https://user:password@api.mobile.example.com",
        "https://user@api.mobile.example.com",
      ];
      for (const url of urlsWithCredentials) {
        expect(() => getMobileApiBaseUrl(url)).toThrow(/credentials/i);

        vi.stubEnv("VITE_MOBILE_API_BASE_URL", url);
        expect(() => getMobileApiBaseUrl()).toThrow(/credentials/i);
      }
    });

    it("normalizes explicit supplied build-time mobile API base URL", () => {
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://api.mobile.example.com///");
      expect(getMobileApiBaseUrl()).toBe("https://api.mobile.example.com");
    });

    it("normalizes explicit supplied runtime mobile API base URL", () => {
      expect(getMobileApiBaseUrl("https://api.mobile.example.com///")).toBe(
        "https://api.mobile.example.com"
      );
      expect(getMobileApiBaseUrl("https://api.mobile.example.com/v1///")).toBe(
        "https://api.mobile.example.com/v1"
      );
    });
  });

  describe("validateMobileAuthResponse", () => {
    it("parses valid response shape into MobileAuthLoginResponse", () => {
      const validPayload = {
        accessToken: "access-token-123",
        refreshToken: "refresh-token-456",
        expiresAt: "2026-09-14T00:00:00.000Z",
        refreshExpiresAt: "2026-10-14T00:00:00.000Z",
        user: {
          id: "u-1",
          email: "user@buckets.test",
          name: "Test User",
        },
      };

      const result = validateMobileAuthResponse(validPayload);
      expect(result).toEqual({
        accessToken: "access-token-123",
        refreshToken: "refresh-token-456",
        expiresAt: "2026-09-14T00:00:00.000Z",
        refreshExpiresAt: "2026-10-14T00:00:00.000Z",
        user: {
          id: "u-1",
          email: "user@buckets.test",
          name: "Test User",
        },
      });
    });

    it("throws when accessToken or refreshToken is missing or empty", () => {
      expect(() =>
        validateMobileAuthResponse({
          accessToken: "",
          refreshToken: "refresh",
          user: { id: "1", email: "a@b.com" },
        })
      ).toThrow(/accessToken/i);

      expect(() =>
        validateMobileAuthResponse({
          accessToken: "access",
          refreshToken: "",
          user: { id: "1", email: "a@b.com" },
        })
      ).toThrow(/refreshToken/i);
    });

    it("throws when user is missing or invalid", () => {
      expect(() =>
        validateMobileAuthResponse({
          accessToken: "acc",
          refreshToken: "ref",
          user: null,
        })
      ).toThrow(/user/i);

      expect(() =>
        validateMobileAuthResponse({
          accessToken: "acc",
          refreshToken: "ref",
          user: { id: "", email: "a@b.com" },
        })
      ).toThrow(/id/i);

      expect(() =>
        validateMobileAuthResponse({
          accessToken: "acc",
          refreshToken: "ref",
          user: { id: "1", email: "" },
        })
      ).toThrow(/email/i);
    });
  });

  describe("login", () => {
    it("POSTs JSON credentials to the absolute URL endpoint and returns parsed session", async () => {
      const mockResponse = {
        accessToken: "tok-abc",
        refreshToken: "tok-def",
        user: {
          id: "user-1",
          email: "nacho@buckets.test",
          name: "Nacho",
        },
      };

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      } as Response);

      const result = await login(
        { email: "nacho@buckets.test", password: "password123" },
        "https://buckets-staging.zaosx.com"
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        "https://buckets-staging.zaosx.com/api/mobile/auth/login",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            email: "nacho@buckets.test",
            password: "password123",
          }),
        }
      );

      expect(result.accessToken).toBe("tok-abc");
      expect(result.refreshToken).toBe("tok-def");
      expect(result.user.email).toBe("nacho@buckets.test");

      fetchSpy.mockRestore();
    });

    it("throws when the server returns a non-2xx status code", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid credentials" }),
      } as Response);

      await expect(
        login(
          { email: "bad@buckets.test", password: "wrong" },
          "https://buckets-staging.zaosx.com"
        )
      ).rejects.toThrow("Invalid credentials");

      fetchSpy.mockRestore();
    });
  });
});
