import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { nativePlugin } = vi.hoisted(() => ({
  nativePlugin: {
    saveSession: vi.fn(),
    getSession: vi.fn(),
    clearSession: vi.fn(),
  },
}));

vi.mock("@/lib/mobile/secure-session", () => ({
  SecureSession: nativePlugin,
}));

import { SecureSession, type MobileSecureSession } from "@/lib/mobile/secure-session";
import {
  readSession,
  refreshSession,
  logoutSession,
  validateMobileRefreshResponse,
  mobileSessionLifecycle,
} from "./session-lifecycle";

describe("Mobile Session Lifecycle Helper", () => {
  const mockUser = {
    id: "user-123",
    email: "user@buckets.test",
    name: "Test User",
  };

  const validAccessToken = `bkt_mobile_at_${"a".repeat(43)}`;
  const validRefreshToken = `bkt_mobile_rt_${"r".repeat(43)}`;
  const rotatedAccessToken = `bkt_mobile_at_${"b".repeat(43)}`;
  const rotatedRefreshToken = `bkt_mobile_rt_${"s".repeat(43)}`;

  const mockSession: MobileSecureSession = {
    accessToken: validAccessToken,
    refreshToken: validRefreshToken,
    user: mockUser,
  };

  const defaultBaseUrl = "https://buckets-staging.zaosx.com";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_MOBILE_API_BASE_URL", defaultBaseUrl);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("Requirement (1): Read SecureSession", () => {
    it("reads current session from SecureSession plugin and returns null when no session exists", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: null });

      const session = await readSession();

      expect(SecureSession.getSession).toHaveBeenCalledTimes(1);
      expect(session).toBeNull();
    });

    it("reads and returns active session when SecureSession contains a valid session", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });

      const session = await readSession();

      expect(SecureSession.getSession).toHaveBeenCalledTimes(1);
      expect(session).toEqual(mockSession);
    });

    it("supports readSession via mobileSessionLifecycle object", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });

      const session = await mobileSessionLifecycle.readSession();

      expect(SecureSession.getSession).toHaveBeenCalledTimes(1);
      expect(session).toEqual(mockSession);
    });
  });

  describe("Requirement (2): Refresh session through explicit remote endpoint & replace session preserving user metadata", () => {
    it("POSTs current refreshToken to /api/mobile/auth/refresh and durably replaces session while preserving user metadata", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.saveSession).mockResolvedValue(undefined);

      const refreshedResponsePayload = {
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        expiresAt: "2026-09-14T02:00:00.000Z",
        refreshExpiresAt: "2026-10-14T02:00:00.000Z",
      };

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => refreshedResponsePayload,
      } as Response);

      const result = await refreshSession(defaultBaseUrl);

      expect(fetchSpy).toHaveBeenCalledWith(
        `${defaultBaseUrl}/api/mobile/auth/refresh`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            refreshToken: mockSession.refreshToken,
          }),
          signal: expect.anything(),
        }
      );

      // Verify SecureSession.saveSession was called replacing the entire session with new tokens while preserving user metadata
      expect(SecureSession.saveSession).toHaveBeenCalledWith({
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        user: mockUser,
      });

      expect(result).toEqual({
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        user: mockUser,
      });

      fetchSpy.mockRestore();
    });

    it("uses VITE_MOBILE_API_BASE_URL when baseUrl argument is omitted", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.saveSession).mockResolvedValue(undefined);

      const refreshedResponsePayload = {
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        expiresAt: "2026-09-14T02:00:00.000Z",
        refreshExpiresAt: "2026-10-14T02:00:00.000Z",
      };

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => refreshedResponsePayload,
      } as Response);

      await refreshSession();

      expect(fetchSpy).toHaveBeenCalledWith(
        `${defaultBaseUrl}/api/mobile/auth/refresh`,
        expect.any(Object)
      );

      fetchSpy.mockRestore();
    });
  });

  describe("Requirement (3): Invalid/failed refresh clears native session and reports unauthenticated", () => {
    it("clears native session and reports unauthenticated when remote refresh returns 401 (invalid/expired/replayed token)", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid credentials" }),
      } as Response);

      const result = await refreshSession(defaultBaseUrl);

      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);
      expect(SecureSession.saveSession).not.toHaveBeenCalled();
      expect(result).toBeNull();

      fetchSpy.mockRestore();
    });

    it("clears native session and reports unauthenticated when remote refresh returns 400 (malformed request)", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: "Invalid request" }),
      } as Response);

      const result = await refreshSession(defaultBaseUrl);

      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);
      expect(SecureSession.saveSession).not.toHaveBeenCalled();
      expect(result).toBeNull();

      fetchSpy.mockRestore();
    });

    it("preserves the native session on a 500 server error", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ error: "Internal server error" }),
      } as Response);

      const result = await refreshSession(defaultBaseUrl);

      expect(SecureSession.clearSession).not.toHaveBeenCalled();
      expect(SecureSession.saveSession).not.toHaveBeenCalled();
      expect(result).toEqual(mockSession);

      fetchSpy.mockRestore();
    });

    it("preserves the native session when offline", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network offline"));

      const result = await refreshSession(defaultBaseUrl);

      expect(SecureSession.clearSession).not.toHaveBeenCalled();
      expect(SecureSession.saveSession).not.toHaveBeenCalled();
      expect(result).toEqual(mockSession);

      fetchSpy.mockRestore();
    });

    it("clears native session and reports unauthenticated when called with no existing session in storage", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: null });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const result = await refreshSession(defaultBaseUrl);

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);
      expect(result).toBeNull();

      fetchSpy.mockRestore();
    });
  });

  describe("Requirement (4): Logout calls explicit /api/mobile/auth/logout with Bearer access token then clears secure storage even if server logout fails", () => {
    it("calls /api/mobile/auth/logout with Bearer access token and clears secure storage on successful logout", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 204,
      } as Response);

      await logoutSession(defaultBaseUrl);

      expect(fetchSpy).toHaveBeenCalledWith(
        `${defaultBaseUrl}/api/mobile/auth/logout`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${mockSession.accessToken}`,
          },
        }
      );
      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("clears native secure storage even when remote server logout fails with 401 Unauthorized", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid credentials" }),
      } as Response);

      await logoutSession(defaultBaseUrl);

      expect(fetchSpy).toHaveBeenCalledWith(
        `${defaultBaseUrl}/api/mobile/auth/logout`,
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: `Bearer ${mockSession.accessToken}`,
          }),
        })
      );
      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("clears native secure storage even when remote server logout fails with 500 Internal Server Error", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 500,
      } as Response);

      await logoutSession(defaultBaseUrl);

      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("clears native secure storage even when network request throws during logout", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network offline"));

      await logoutSession(defaultBaseUrl);

      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("clears native secure storage when no active session exists in storage without making network request", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: null });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch");

      await logoutSession(defaultBaseUrl);

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("supports logout via mobileSessionLifecycle object", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 204,
      } as Response);

      await mobileSessionLifecycle.logout(defaultBaseUrl);

      expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });
  });

  describe("Requirement: Validate rotated response token shapes and formats", () => {
    it("parses and returns valid token shape when tokens match mobile format", () => {
      const payload = {
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        expiresAt: "2026-09-14T12:00:00.000Z",
        refreshExpiresAt: "2026-10-14T12:00:00.000Z",
      };

      const result = validateMobileRefreshResponse(payload);
      expect(result).toEqual({
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        expiresAt: "2026-09-14T12:00:00.000Z",
        refreshExpiresAt: "2026-10-14T12:00:00.000Z",
      });
    });

    it("rejects non-object or null payloads", () => {
      expect(() => validateMobileRefreshResponse(null)).toThrow(/Invalid response format/i);
      expect(() => validateMobileRefreshResponse("string")).toThrow(/Invalid response format/i);
      expect(() => validateMobileRefreshResponse(123)).toThrow(/Invalid response format/i);
    });

    it("rejects missing or empty accessToken", () => {
      expect(() =>
        validateMobileRefreshResponse({
          accessToken: "",
          refreshToken: rotatedRefreshToken,
        })
      ).toThrow(/accessToken/i);

      expect(() =>
        validateMobileRefreshResponse({
          refreshToken: rotatedRefreshToken,
        })
      ).toThrow(/accessToken/i);
    });

    it("rejects missing or empty refreshToken", () => {
      expect(() =>
        validateMobileRefreshResponse({
          accessToken: rotatedAccessToken,
          refreshToken: "",
        })
      ).toThrow(/refreshToken/i);

      expect(() =>
        validateMobileRefreshResponse({
          accessToken: rotatedAccessToken,
        })
      ).toThrow(/refreshToken/i);
    });

    it("rejects nonempty accessToken with invalid mobile token format", () => {
      const invalidAccessTokens = [
        "invalid-token-format",
        `bkt_mobile_rt_${"a".repeat(43)}`, // wrong prefix
        "bkt_mobile_at_short",
        `bkt_mobile_at_${"a".repeat(42)}`, // 42 chars (too short)
        `bkt_mobile_at_${"a".repeat(44)}`, // 44 chars (too long)
        `bkt_mobile_at_${"a".repeat(40)}!@#`, // invalid characters
        `bkt_mobile_at_${"a".repeat(500)}`, // oversized
      ];

      for (const accessToken of invalidAccessTokens) {
        expect(
          () =>
            validateMobileRefreshResponse({
              accessToken,
              refreshToken: rotatedRefreshToken,
            }),
          `Expected accessToken "${accessToken}" to be rejected`
        ).toThrow(/accessToken/i);
      }
    });

    it("rejects nonempty refreshToken with invalid mobile token format", () => {
      const invalidRefreshTokens = [
        "invalid-refresh-format",
        `bkt_mobile_at_${"r".repeat(43)}`, // wrong prefix
        "bkt_mobile_rt_short",
        `bkt_mobile_rt_${"r".repeat(42)}`, // 42 chars (too short)
        `bkt_mobile_rt_${"r".repeat(44)}`, // 44 chars (too long)
        `bkt_mobile_rt_${"r".repeat(40)}!@#`, // invalid characters
        `bkt_mobile_rt_${"r".repeat(500)}`, // oversized
      ];

      for (const refreshToken of invalidRefreshTokens) {
        expect(
          () =>
            validateMobileRefreshResponse({
              accessToken: rotatedAccessToken,
              refreshToken,
            }),
          `Expected refreshToken "${refreshToken}" to be rejected`
        ).toThrow(/refreshToken/i);
      }
    });

    it("clears native session and returns null when remote refresh returns 200 with invalid token shapes or formats", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      const invalidPayloads = [
        { accessToken: "" },
        { refreshToken: "" },
        { accessToken: rotatedAccessToken, refreshToken: "" },
        { accessToken: "", refreshToken: rotatedRefreshToken },
        { accessToken: "invalid-token-format", refreshToken: rotatedRefreshToken },
        { accessToken: rotatedAccessToken, refreshToken: "invalid-refresh-format" },
        { accessToken: "not_a_valid_at", refreshToken: "not_a_valid_rt" },
        { accessToken: `bkt_mobile_at_${"a".repeat(42)}`, refreshToken: rotatedRefreshToken },
        { accessToken: rotatedAccessToken, refreshToken: `bkt_mobile_rt_${"b".repeat(44)}` },
        { accessToken: `bkt_mobile_rt_${"a".repeat(43)}`, refreshToken: `bkt_mobile_at_${"b".repeat(43)}` }, // swapped prefixes
        null,
        "not an object",
      ];

      for (const payload of invalidPayloads) {
        vi.clearAllMocks();
        vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });

        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => payload,
        } as Response);

        const result = await refreshSession(defaultBaseUrl);

        expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);
        expect(SecureSession.saveSession).not.toHaveBeenCalled();
        expect(result).toBeNull();

        fetchSpy.mockRestore();
      }
    });
  });

  it.each([429, 502, 503])("retains credentials on temporary HTTP %s", async (status) => {
    vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
    await expect(refreshSession(defaultBaseUrl)).resolves.toEqual(mockSession);
    expect(SecureSession.clearSession).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  it("does not destroy storage after a native read error", async () => {
    vi.mocked(SecureSession.getSession).mockRejectedValueOnce(new Error("Storage unavailable"));
    await expect(refreshSession(defaultBaseUrl)).resolves.toBeNull();
    expect(SecureSession.clearSession).not.toHaveBeenCalled();
  });

  it("logs out using the rotated credential if refresh was already in flight", async () => {
    const rotated = { ...mockSession, accessToken: rotatedAccessToken, refreshToken: rotatedRefreshToken };
    vi.mocked(SecureSession.getSession).mockResolvedValueOnce({ session: mockSession }).mockResolvedValue({ session: rotated });
    let finish!: (response: Response) => void;
    const request = vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const refresh = refreshSession(defaultBaseUrl);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const logout = logoutSession(defaultBaseUrl);
    finish(new Response(JSON.stringify({ accessToken: rotatedAccessToken, refreshToken: rotatedRefreshToken })));
    await Promise.all([refresh, logout]);
    expect(request).toHaveBeenLastCalledWith(`${defaultBaseUrl}/api/mobile/auth/logout`, expect.objectContaining({ headers: { Authorization: `Bearer ${rotatedAccessToken}` } }));
    expect(SecureSession.clearSession).toHaveBeenCalledTimes(1);
    request.mockRestore();
  });

  describe("Requirement: Prevent concurrent refresh races with module single-flight promise", () => {
    it("deduplicates concurrent refreshSession calls into a single network request where both share one fetch and one outcome", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.saveSession).mockResolvedValue(undefined);

      const refreshedResponsePayload = {
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
      };

      let resolveFetch!: (value: Response) => void;
      const delayedFetchPromise = new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => delayedFetchPromise);

      // Launch two concurrent refreshSession calls (simulating concurrent callers avoiding replay race)
      const call1 = refreshSession(defaultBaseUrl);
      const call2 = refreshSession(defaultBaseUrl);

      // Wait until fetch is called
      await vi.waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      // Now resolve the single fetch
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => refreshedResponsePayload,
      } as Response);

      const [res1, res2] = await Promise.all([call1, call2]);

      // Both callers share the exact same outcome object
      expect(res1).toEqual({
        accessToken: rotatedAccessToken,
        refreshToken: rotatedRefreshToken,
        user: mockUser,
      });
      expect(res2).toBe(res1);

      // fetch and saveSession should only have been called ONCE across both concurrent calls
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(SecureSession.saveSession).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
    });

    it("allows a subsequent refreshSession call after single-flight settles", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.saveSession).mockResolvedValue(undefined);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          accessToken: rotatedAccessToken,
          refreshToken: rotatedRefreshToken,
        }),
      } as Response);

      // First call
      await refreshSession(defaultBaseUrl);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Second subsequent call after first resolved
      await refreshSession(defaultBaseUrl);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      fetchSpy.mockRestore();
    });

    it("handles concurrent refresh failure and clears single-flight for subsequent calls", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
      vi.mocked(SecureSession.clearSession).mockResolvedValue(undefined);

      let rejectFetch!: (err: Error) => void;
      const delayedFetchPromise = new Promise<Response>((_, reject) => {
        rejectFetch = reject;
      });

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => delayedFetchPromise);

      const call1 = refreshSession(defaultBaseUrl);
      const call2 = refreshSession(defaultBaseUrl);

      // Wait until fetch is called
      await vi.waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      rejectFetch(new Error("Network disconnect"));

      const [res1, res2] = await Promise.all([call1, call2]);

      expect(res1).toEqual(mockSession);
      expect(res2).toEqual(mockSession);
      expect(SecureSession.clearSession).not.toHaveBeenCalled();

      // Verify subsequent call starts a new request
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          accessToken: rotatedAccessToken,
          refreshToken: rotatedRefreshToken,
        }),
      } as Response);
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });

      const nextRes = await refreshSession(defaultBaseUrl);
      expect(nextRes?.accessToken).toBe(rotatedAccessToken);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      fetchSpy.mockRestore();
    });
  });
});
