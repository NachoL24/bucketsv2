// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

Object.assign(globalThis, { React });
vi.mock("./signup-form", () => ({
  default: () => <form aria-label="Crear cuenta" />,
}));

import SignupPage from "./page";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it("shows no registration form when visiting /signup with registration closed", () => {
  vi.stubEnv("BUCKETS_ALLOW_PUBLIC_SIGNUP", undefined);
  render(<SignupPage />);
  expect(screen.getByRole("heading", { name: "El registro está cerrado" })).toBeInTheDocument();
  expect(screen.queryByRole("form")).not.toBeInTheDocument();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/login");
});

it("shows the form after an explicit opt-in", () => {
  vi.stubEnv("BUCKETS_ALLOW_PUBLIC_SIGNUP", "true");
  render(<SignupPage />);
  expect(screen.getByRole("form", { name: "Crear cuenta" })).toBeInTheDocument();
});
