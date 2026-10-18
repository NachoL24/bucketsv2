// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ configure: vi.fn(), readPending: vi.fn(), acknowledge: vi.fn(), save: vi.fn() }));
vi.mock("./notification-capture", () => ({ NotificationCapture: mocks }));
vi.mock("./notification-inbox-repository", () => ({ IndexedDbNotificationInboxRepository: class { save = mocks.save; } }));
vi.mock("./parsers", () => ({ notificationCaptureConfiguration: () => ({}), parseCapturedNotifications: async (items: unknown[]) => items }));
import { useNotificationCapture } from "./use-notification-capture";

const item = { id: "synthetic-native-id", source: "Galicia", amount: "100", currency: "ARS", rawText: "Synthetic purchase", occurredAt: "2026-09-02T12:00:00Z" };
let tick: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.configure.mockResolvedValue(undefined);
  mocks.readPending.mockResolvedValue({ items: JSON.stringify([item]) });
  mocks.acknowledge.mockResolvedValue(undefined);
  mocks.save.mockResolvedValue(undefined);
  vi.spyOn(window, "setInterval").mockImplementation((callback) => {
    tick = callback as () => void;
    return 123 as unknown as ReturnType<typeof window.setInterval>;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("durable notification handoff", () => {
  it("acknowledges the native queue only after inbox persistence commits", async () => {
    let commit: () => void = () => {};
    mocks.save.mockImplementation(() => new Promise<void>((resolve) => { commit = resolve; }));
    renderHook(() => useNotificationCapture(true));
    await act(async () => {});
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.acknowledge).not.toHaveBeenCalled();
    await act(async () => commit());
    expect(mocks.acknowledge).toHaveBeenCalledWith({ ids: [item.id] });
  });
  it("retains native text for retry if encryption or IndexedDB fails", async () => {
    mocks.save.mockRejectedValueOnce(new Error("storage unavailable"));
    renderHook(() => useNotificationCapture(true));
    await act(async () => {});
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.acknowledge).not.toHaveBeenCalled();
    await act(async () => tick());
    expect(mocks.acknowledge).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });
  it("does not access native notifications when capture is disabled", async () => {
    renderHook(() => useNotificationCapture(false));
    await act(async () => {});
    expect(mocks.readPending).not.toHaveBeenCalled();
  });
  it("does not rewrite the native queue when a poll returns no notifications", async () => {
    mocks.readPending.mockResolvedValue({ items: "[]" });
    renderHook(() => useNotificationCapture(true));
    await act(async () => {});
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.acknowledge).not.toHaveBeenCalled();
  });
});
