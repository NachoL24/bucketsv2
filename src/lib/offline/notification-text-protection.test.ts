import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ platform: vi.fn(), sealText: vi.fn(), openText: vi.fn() }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: mocks.platform }, registerPlugin: () => mocks }));
import { canRetainNotificationText, notificationTextProtection, NOTIFICATION_TEXT_TTL_MS } from "./notification-text-protection";

beforeEach(() => { vi.clearAllMocks(); mocks.platform.mockReturnValue("android"); });
afterEach(() => vi.restoreAllMocks());

describe("notification text protection", () => {
  it("uses the native keystore bridge with the candidate ID and returns only ciphertext", async () => {
    mocks.sealText.mockResolvedValue({ ciphertext: "v1.encrypted.synthetic" });
    mocks.openText.mockResolvedValue({ text: "synthetic purchase" });
    expect(await notificationTextProtection.seal("candidate-id", "synthetic purchase")).toBe("v1.encrypted.synthetic");
    expect(mocks.sealText).toHaveBeenCalledWith({ id: "candidate-id", text: "synthetic purchase" });
    expect(await notificationTextProtection.open("candidate-id", "v1.encrypted.synthetic")).toBe("synthetic purchase");
    expect(mocks.openText).toHaveBeenCalledWith({ id: "candidate-id", ciphertext: "v1.encrypted.synthetic" });
  });
  it("has no plaintext fallback if the keystore fails", async () => {
    mocks.sealText.mockRejectedValue(new Error("keystore unavailable"));
    await expect(notificationTextProtection.seal("candidate-id", "sensitive text")).rejects.toThrow("keystore unavailable");
  });
  it("rejects an invalid bridge response rather than acknowledging unprotected text", async () => {
    mocks.sealText.mockResolvedValue({ ciphertext: null });
    await expect(notificationTextProtection.seal("candidate-id", "synthetic purchase")).rejects.toThrow("unavailable");
  });
  it("does not persist raw text or generate a local key in a browser", async () => {
    mocks.platform.mockReturnValue("web");
    expect(await notificationTextProtection.seal("candidate-id", "synthetic purchase")).toBeNull();
    expect(mocks.sealText).not.toHaveBeenCalled();
    await expect(notificationTextProtection.open("candidate-id", "ciphertext")).rejects.toThrow("unavailable");
  });
  it("rejects invalid, old and far-future timestamps at the retention boundary", () => {
    const now = Date.parse("2026-09-02T12:00:00Z");
    expect(canRetainNotificationText(new Date(now - NOTIFICATION_TEXT_TTL_MS + 1).toISOString(), now)).toBe(true);
    expect(canRetainNotificationText(new Date(now - NOTIFICATION_TEXT_TTL_MS).toISOString(), now)).toBe(false);
    expect(canRetainNotificationText("invalid", now)).toBe(false);
    expect(canRetainNotificationText(new Date(now + 10 * 60_000).toISOString(), now)).toBe(false);
  });
});
