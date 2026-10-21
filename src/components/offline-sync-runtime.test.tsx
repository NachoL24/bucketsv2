/**
 * @vitest-environment jsdom
 */
import React from "react";
import "fake-indexeddb/auto";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IndexedDbOutboxRepository, type OfflineMovementCommand } from "@/lib/offline/outbox";
import { OfflineSyncRuntime } from "./offline-sync-runtime";

const { mutateAsync, isNative } = vi.hoisted(() => ({ mutateAsync: vi.fn(), isNative: vi.fn(() => true) }));
vi.mock("@/trpc/react", () => ({
  api: { movement: { create: { useMutation: () => ({ mutateAsync }) } } },
}));
vi.mock("@/lib/offline/submit", () => ({ isCapacitorClient: isNative }));

const ownerCommand: OfflineMovementCommand = {
  clientMutationId: "00000000-0000-0000-0000-000000000101",
  payload: { type: "income", accountToId: "owner-account", amountTo: "120" },
  createdAt: "2026-10-19T12:00:00.000Z",
};
const otherCommand: OfflineMovementCommand = {
  ...ownerCommand,
  clientMutationId: "00000000-0000-0000-0000-000000000102",
  payload: { type: "income", accountToId: "other-account", amountTo: "999" },
};

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

describe("OfflineSyncRuntime", () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue(undefined);
    isNative.mockReturnValue(true);
  });

  it("delivers only the authenticated user's queued command after reconnect", async () => {
    const outbox = new IndexedDbOutboxRepository();
    await outbox.enqueue(ownerCommand, "reconnect-user-a");
    await outbox.enqueue(otherCommand, "reconnect-user-b");
    setOnline(false);
    render(<OfflineSyncRuntime ownerUserId="reconnect-user-a" />);

    expect(mutateAsync).not.toHaveBeenCalled();
    setOnline(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith(ownerCommand.payload);
    await expect(outbox.pending("reconnect-user-a")).resolves.toHaveLength(0);
    await expect(outbox.pending("reconnect-user-b")).resolves.toEqual([
      expect.objectContaining({ clientMutationId: otherCommand.clientMutationId, status: "pending" }),
    ]);
  });

  it("does not sync when logout removes the authenticated owner", async () => {
    const outbox = new IndexedDbOutboxRepository();
    const loggedOutCommand = { ...ownerCommand, clientMutationId: "00000000-0000-0000-0000-000000000103" };
    await outbox.enqueue(loggedOutCommand, "logout-user-a");
    setOnline(false);
    const view = render(<OfflineSyncRuntime ownerUserId="logout-user-a" />);
    await act(async () => { view.rerender(<OfflineSyncRuntime ownerUserId={null} />); });
    setOnline(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });

    expect(mutateAsync).not.toHaveBeenCalled();
    await expect(outbox.pending("logout-user-a")).resolves.toEqual([
      expect.objectContaining({ clientMutationId: loggedOutCommand.clientMutationId, status: "pending" }),
    ]);
  });
});
