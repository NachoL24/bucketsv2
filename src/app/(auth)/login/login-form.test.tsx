// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
Object.assign(globalThis, { React });

const mocks = vi.hoisted(() => ({ signIn: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next-auth/react", () => ({ signIn: mocks.signIn }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
import LoginForm from "./login-form";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.signIn.mockResolvedValue({ error: null });
});

function submitLogin(callbackUrl?: string) {
  render(<LoginForm callbackUrl={callbackUrl} />);
  fireEvent.change(screen.getByPlaceholderText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.change(screen.getByPlaceholderText("Password"), { target: { value: "test-password-123" } });
  fireEvent.submit(screen.getByRole("button", { name: "Entrar" }).closest("form")!);
}

describe("password login OAuth continuation", () => {
  it.each([
    "/oauth/authorize?client_id=client&redirect_uri=https%3A%2F%2Fclient.example%2Fcallback&state=a%2Bb",
    "/oauth/connections",
  ])("resumes the safe OAuth destination after login: %s", async (callbackUrl) => {
    submitLogin(callbackUrl);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(callbackUrl));
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
      email: "owner@example.com", password: "test-password-123", redirect: false,
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([undefined, "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/oauth/authorize/../other"])(
    "falls back to home for a missing or unsafe callback: %s", async (callbackUrl) => {
      submitLogin(callbackUrl);
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/"));
    },
  );

  it("keeps the user on login when credentials fail", async () => {
    mocks.signIn.mockResolvedValue({ error: "CredentialsSignin" });
    submitLogin("/oauth/connections");
    expect(await screen.findByText("Email o password incorrectos.")).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Entrar" })).not.toBeDisabled();
  });
});

it("hides signup by default without hiding credentials login", () => {
  const { rerender } = render(<LoginForm />);
  expect(screen.queryByRole("link", { name: "Crear cuenta" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Entrar" })).toBeInTheDocument();
  rerender(<LoginForm allowRegistration />);
  expect(screen.getByRole("link", { name: "Crear cuenta" })).toHaveAttribute("href", "/signup");
});
