import { afterEach, describe, expect, it, vi } from "vitest";

import { isCapacitorClient, shouldQueueOffline } from "@/lib/offline/submit";

afterEach(() => vi.unstubAllGlobals());

describe("offline submit policy", () => {
  it("does not mistake the browser Capacitor shim for a native installation", () => {
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => "web" } });
    expect(isCapacitorClient()).toBe(false);
  });
  it.each(["android", "ios"])("recognizes the %s native bridge", (platform) => {
    vi.stubGlobal("window", { Capacitor: { getPlatform: () => platform } });
    expect(isCapacitorClient()).toBe(true);
  });
  it("queues only when the Capacitor client is offline", () => {
    expect(shouldQueueOffline({ isCapacitor: true, online: false, message: "" })).toBe(true);
    expect(shouldQueueOffline({ isCapacitor: false, online: false, message: "" })).toBe(false);
  });

  it("queues a Capacitor network failure even when online status is stale", () => {
    expect(
      shouldQueueOffline({ isCapacitor: true, online: true, message: "Failed to fetch" }),
    ).toBe(true);
  });

  it("does not hide server validation errors in the outbox", () => {
    expect(
      shouldQueueOffline({ isCapacitor: true, online: true, message: "Bucket no encontrado" }),
    ).toBe(false);
  });
});
