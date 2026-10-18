// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ReactNode } from "react";
Object.assign(globalThis, { React });

const config = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/server/auth/google", () => ({ googleEnabled: () => config.enabled }));
vi.mock("../google-link/actions", () => ({ startGoogleSignIn: async () => {} }));
vi.mock("./login-form", () => ({
  default: ({ callbackUrl }: { callbackUrl: string }) => <div data-testid="password-login" data-callback-url={callbackUrl}>Password login</div>,
}));
vi.mock("../google-link/submit-button", () => ({
  SubmitButton: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
import LoginPage, { dynamic } from "./page";

const page = (callbackUrl?: string | string[]) => LoginPage({ searchParams: Promise.resolve({ callbackUrl }) });

afterEach(cleanup);
beforeEach(() => { config.enabled = false; });

describe("login runtime Google configuration", () => {
  it("opts out of build-time prerendering", () => {
    expect(dynamic).toBe("force-dynamic");
  });
  it("keeps credentials available while Google is disabled", async () => {
    render(await page());
    expect(screen.getByText("Password login")).toBeInTheDocument();
    expect(screen.getByTestId("password-login")).toHaveAttribute("data-callback-url", "/");
    expect(screen.queryByRole("button", { name: "Entrar con Google" })).not.toBeInTheDocument();
  });
  it("shows Google from runtime configuration without rebuilding", async () => {
    const { rerender } = render(await page());
    config.enabled = true;
    rerender(await page());
    expect(screen.getByRole("button", { name: "Entrar con Google" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Vincular o administrar Google en mi cuenta actual" })).toHaveAttribute("href", "/google-link");
    expect(screen.getByText("Password login")).toBeInTheDocument();
  });
});

describe("login OAuth continuation", () => {
  it.each([
    "/oauth/authorize?client_id=client&redirect_uri=https%3A%2F%2Fclient.example%2Fcallback&state=a%2Bb",
    "/oauth/connections",
  ])("passes the safe return to both login methods: %s", async (callbackUrl) => {
    config.enabled = true;
    const { container } = render(await page(callbackUrl));
    expect(screen.getByTestId("password-login")).toHaveAttribute("data-callback-url", callbackUrl);
    expect(container.querySelector('input[name="callbackUrl"]')).toHaveValue(callbackUrl);
  });

  it.each([
    "https://evil.example/oauth/authorize",
    "//evil.example/oauth/authorize",
    "/\\evil.example/oauth/authorize",
    "javascript:alert(1)",
    "/oauth/authorize/../../api/auth/signout",
    "/other-page",
    ["/oauth/connections", "https://evil.example"],
  ])("discards an unsafe or ambiguous return: %s", async (callbackUrl) => {
    config.enabled = true;
    const { container } = render(await page(callbackUrl));
    expect(screen.getByTestId("password-login")).toHaveAttribute("data-callback-url", "/");
    expect(container.querySelector('input[name="callbackUrl"]')).toHaveValue("/");
  });
});
