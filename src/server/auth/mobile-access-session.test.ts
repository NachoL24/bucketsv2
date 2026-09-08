import { describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

import { resolveSessionFromRequestAuth } from "./mobile-access-session";

const cookieSession: Session = {
  user: { id: "cookie-user", email: "cookie@example.com", name: "Cookie user" },
  expires: "2099-01-01",
};

describe("resolveSessionFromRequestAuth", () => {
  it("keeps the existing cookie session path when no bearer credential is supplied", async () => {
    const resolveCookieSession = vi.fn().mockResolvedValue(cookieSession);
    const validateAccessToken = vi.fn();

    await expect(resolveSessionFromRequestAuth({
      authorization: null,
      resolveCookieSession,
      validateAccessToken,
    })).resolves.toBe(cookieSession);
    expect(validateAccessToken).not.toHaveBeenCalled();
  });

  it("maps a valid bearer credential into a compatible session without reading cookies", async () => {
    const resolveCookieSession = vi.fn();
    const validateAccessToken = vi.fn().mockResolvedValue({
      user: { id: "mobile-user", email: "mobile@example.com", displayName: "Mobile user" },
      session: { accessExpiresAt: new Date("2099-01-01T00:00:00.000Z") },
    });

    await expect(resolveSessionFromRequestAuth({
      authorization: "Bearer bkt_mobile_at_" + "a".repeat(43),
      resolveCookieSession,
      validateAccessToken,
    })).resolves.toEqual({
      user: { id: "mobile-user", email: "mobile@example.com", name: "Mobile user" },
      expires: "2099-01-01T00:00:00.000Z",
    });
    expect(resolveCookieSession).not.toHaveBeenCalled();
  });

  it("does not fall back to cookies when a supplied bearer credential is invalid", async () => {
    const resolveCookieSession = vi.fn().mockResolvedValue(cookieSession);
    const validateAccessToken = vi.fn().mockResolvedValue(null);

    await expect(resolveSessionFromRequestAuth({
      authorization: "Bearer bkt_mobile_at_invalid",
      resolveCookieSession,
      validateAccessToken,
    })).resolves.toBeNull();
    expect(resolveCookieSession).not.toHaveBeenCalled();
  });
});
