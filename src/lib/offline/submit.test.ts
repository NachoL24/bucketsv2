import { describe, expect, it } from "vitest";

import { shouldQueueOffline } from "@/lib/offline/submit";

describe("offline submit policy", () => {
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
