import { describe, expect, it, vi } from "vitest";

const { nativePlugin, registerPlugin } = vi.hoisted(() => ({
  nativePlugin: {
    saveSession: vi.fn(),
    getSession: vi.fn(),
    clearSession: vi.fn(),
  },
  registerPlugin: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => {
    registerPlugin(name);
    return nativePlugin;
  },
}));

import { SecureSession, type MobileSecureSession } from "./secure-session";

describe("SecureSession", () => {
  it("registers the native secure-session plugin", () => {
    expect(SecureSession).toBe(nativePlugin);
    expect(registerPlugin).toHaveBeenCalledWith("SecureSession");
  });

  it("passes the complete typed session to the native plugin", async () => {
    const session: MobileSecureSession = {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      user: { id: "user-id", email: "user@example.com", name: null },
    };

    await SecureSession.saveSession(session);

    expect(nativePlugin.saveSession).toHaveBeenCalledWith(session);
  });
});
