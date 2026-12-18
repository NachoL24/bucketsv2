/** @vitest-environment jsdom */
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider, THEME_STORAGE_KEY } from "./provider";

const storage = new Map<string, string>();
beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key), clear: () => storage.clear() } });
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() });
});
afterEach(() => { cleanup(); localStorage.clear(); document.documentElement.className = ""; });
describe("shared appearance preference", () => {
  it("changes both the document palette and the persisted preference", async () => {
    render(<AppearanceProvider><p>Contenido</p></AppearanceProvider>);
    fireEvent.change(screen.getByLabelText("Tema"), { target: { value: "light" } });
    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    fireEvent.change(screen.getByLabelText("Tema"), { target: { value: "dark" } });
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });
  it("can follow the device theme without overwriting the selected system preference", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() });
    render(<AppearanceProvider><p>Contenido</p></AppearanceProvider>);
    fireEvent.change(screen.getByLabelText("Tema"), { target: { value: "system" } });
    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
  });
  it("restores the choice on a fresh mount without needing an API or session", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    render(<AppearanceProvider><p>Login</p></AppearanceProvider>);
    await waitFor(() => expect(screen.getByLabelText("Tema")).toHaveValue("light"));
    expect(document.documentElement).toHaveClass("light");
  });
});
