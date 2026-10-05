// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ReactNode } from "react";
Object.assign(globalThis, { React });

const config = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/server/auth/google", () => ({ googleEnabled: () => config.enabled }));
vi.mock("../google-link/actions", () => ({ startGoogleSignIn: async () => {} }));
vi.mock("./login-form", () => ({ default: () => <div>Password login</div> }));
vi.mock("../google-link/submit-button", () => ({
  SubmitButton: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
import LoginPage, { dynamic } from "./page";

afterEach(cleanup);
beforeEach(() => { config.enabled = false; });

describe("login runtime Google configuration", () => {
  it("opts out of build-time prerendering", () => {
    expect(dynamic).toBe("force-dynamic");
  });
  it("keeps credentials available while Google is disabled", () => {
    render(<LoginPage />);
    expect(screen.getByText("Password login")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar con Google" })).not.toBeInTheDocument();
  });
  it("shows Google from runtime configuration without rebuilding", () => {
    const { rerender } = render(<LoginPage />);
    config.enabled = true;
    rerender(<LoginPage />);
    expect(screen.getByRole("button", { name: "Entrar con Google" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Vincular o administrar Google en mi cuenta actual" })).toHaveAttribute("href", "/google-link");
    expect(screen.getByText("Password login")).toBeInTheDocument();
  });
});
