/**
 * @vitest-environment jsdom
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/buckets" }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("@/components/ui/button", async () => {
  const React = await import("react");
  return { Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement("button", props) };
});

import { DashboardNav } from "./dashboard-nav";

describe("DashboardNav mobile contact placement", () => {
  it("keeps Contactos out of the mobile bottom bar while retaining it in the desktop sidebar", () => {
    render(<DashboardNav />);
    const contacts = screen.getByRole("link", { name: /contactos/i });
    expect(contacts.className).toContain("hidden");
    expect(contacts.className).toContain("md:flex");
  });
});
