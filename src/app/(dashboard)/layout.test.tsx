/**
 * @vitest-environment jsdom
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), runtimeProps: vi.fn() }));
vi.mock("@/server/auth", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/components/dashboard-nav", () => ({ DashboardNav: () => null }));
vi.mock("@/components/quick-add-menu", () => ({
  QuickAddMenu: () => <div data-testid="global-quick-add" />,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/components/offline-sync-runtime", () => ({
  OfflineSyncRuntime: (props: { ownerUserId: string | null }) => {
    mocks.runtimeProps(props);
    return <div data-testid="offline-sync-owner">{props.ownerUserId ?? "none"}</div>;
  },
}));

import DashboardLayout from "./layout";

const validOwner = "11111111-1111-4111-8111-111111111111";

describe("DashboardLayout offline sync owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes the authenticated session UUID to the offline sync runtime", async () => {
    mocks.auth.mockResolvedValue({ user: { id: validOwner } });
    render(await DashboardLayout({ children: <div>Dashboard</div> }));

    expect(screen.getByTestId("offline-sync-owner")).toHaveTextContent(validOwner);
    expect(mocks.runtimeProps).toHaveBeenCalledWith({ ownerUserId: validOwner });
  });

  it("does not pass malformed session identities as an outbox owner", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "not-a-uuid" } });
    render(await DashboardLayout({ children: <div>Dashboard</div> }));

    expect(screen.getByTestId("offline-sync-owner")).toHaveTextContent("none");
    expect(mocks.runtimeProps).toHaveBeenCalledWith({ ownerUserId: null });
  });

  it("does not mount a floating quick-add action over the mobile Register tab", async () => {
    mocks.auth.mockResolvedValue({ user: { id: validOwner } });
    render(await DashboardLayout({ children: <div>Dashboard</div> }));

    expect(screen.queryByTestId("global-quick-add")).not.toBeInTheDocument();
  });
});
