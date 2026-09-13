/**
 * @vitest-environment jsdom
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { SecureSession, type MobileSecureSession } from "@/lib/mobile/secure-session";
import { MobileShell } from "./shell";

// Mock SecureSession native plugin
vi.mock("@/lib/mobile/secure-session", () => ({
  SecureSession: {
    getSession: vi.fn(),
    saveSession: vi.fn(),
    clearSession: vi.fn(),
  },
}));

const mockSession: MobileSecureSession = {
  accessToken: "test-access-token",
  refreshToken: "test-refresh-token",
  user: {
    id: "user-123",
    email: "user@buckets.test",
    name: "Nacho",
  },
};

describe("MobileShell (Local Capacitor Static Bundle)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Requirement (3): Native session guard", () => {
    it("routes to login screen when native session is absent", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: null });

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
    });
  });

  describe("Requirement (1): Route selection for offline routes", () => {
    beforeEach(() => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });
    });

    it.each([
      { route: "summary" as const, testId: "route-summary" },
      { route: "accounts" as const, testId: "route-accounts" },
      { route: "buckets" as const, testId: "route-buckets" },
      { route: "movements" as const, testId: "route-movements" },
      { route: "notifications" as const, testId: "route-notifications" },
    ])("selects offline $route route", async ({ route, testId }) => {
      render(<MobileShell initialRoute={route} />);

      await waitFor(() => {
        expect(screen.getByTestId(testId)).toBeInTheDocument();
      });
      expect(screen.getByTestId("mobile-dashboard-shell")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-login-screen")).not.toBeInTheDocument();
    });

    it("navigates between offline routes via bottom navigation", async () => {
      render(<MobileShell initialRoute="summary" />);

      await waitFor(() => {
        expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      });

      // Navigate to Accounts
      fireEvent.click(screen.getByRole("tab", { name: /cuentas|accounts/i }));
      await waitFor(() => {
        expect(screen.getByTestId("route-accounts")).toBeInTheDocument();
      });

      // Navigate to Buckets
      fireEvent.click(screen.getByRole("tab", { name: /buckets/i }));
      await waitFor(() => {
        expect(screen.getByTestId("route-buckets")).toBeInTheDocument();
      });

      // Navigate to Movements
      fireEvent.click(screen.getByRole("tab", { name: /movimientos|movements/i }));
      await waitFor(() => {
        expect(screen.getByTestId("route-movements")).toBeInTheDocument();
      });

      // Navigate to Notifications
      fireEvent.click(screen.getByRole("tab", { name: /avisos|notificaciones|notifications/i }));
      await waitFor(() => {
        expect(screen.getByTestId("route-notifications")).toBeInTheDocument();
      });
    });
  });

  describe("Requirement (2): Zero network / SSR dependency", () => {
    it("boots and navigates across all offline routes without making network requests or requiring SSR", async () => {
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: mockSession });

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        throw new Error("Network unavailable: mobile shell must be completely offline-capable");
      });

      render(<MobileShell initialRoute="summary" />);

      // Summary route renders offline without network call
      await waitFor(() => {
        expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      });

      // Navigate across all remaining routes offline
      const navTargets = [
        { tab: /cuentas|accounts/i, testId: "route-accounts" },
        { tab: /buckets/i, testId: "route-buckets" },
        { tab: /movimientos|movements/i, testId: "route-movements" },
        { tab: /avisos|notificaciones|notifications/i, testId: "route-notifications" },
      ];

      for (const target of navTargets) {
        fireEvent.click(screen.getByRole("tab", { name: target.tab }));
        await waitFor(() => {
          expect(screen.getByTestId(target.testId)).toBeInTheDocument();
        });
      }

      // Verify zero network requests were attempted
      expect(fetchSpy).not.toHaveBeenCalled();

      fetchSpy.mockRestore();
    });
  });

  describe("Requirement: First-login flow (Remote Mobile-Auth & SecureSession)", () => {
    const mockAuthResponse = {
      accessToken: "mock-access-token-123",
      refreshToken: "mock-refresh-token-456",
      expiresAt: "2026-09-14T22:00:00.000Z",
      refreshExpiresAt: "2026-10-14T22:00:00.000Z",
      user: {
        id: "usr-999",
        email: "firstlogin@buckets.test",
        name: "First User",
      },
    };

    beforeEach(() => {
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://buckets-staging.zaosx.com");
      vi.mocked(SecureSession.getSession).mockResolvedValue({ session: null });
      vi.mocked(SecureSession.saveSession).mockResolvedValue(undefined);
    });

    const getEmailInput = () => {
      const el =
        screen.queryByLabelText(/email/i) ||
        screen.queryByPlaceholderText(/email/i) ||
        screen.queryByRole("textbox", { name: /email/i }) ||
        screen.queryByTestId("login-email-input");
      if (!el) {
        throw new Error("Email input field not found on login screen");
      }
      return el;
    };

    const getPasswordInput = () => {
      const el =
        screen.queryByLabelText(/password|contraseña/i) ||
        screen.queryByPlaceholderText(/password|contraseña/i) ||
        screen.queryByTestId("login-password-input");
      if (!el) {
        throw new Error("Password input field not found on login screen");
      }
      return el;
    };

    const getSubmitButton = () => {
      const el =
        screen.queryByRole("button", { name: /entrar|iniciar sesión|login|sign in/i }) ||
        screen.queryByTestId("login-submit-button");
      if (!el) {
        throw new Error("Submit button not found on login screen");
      }
      return el;
    };

    it("renders email and password fields and submit button when native session is absent", async () => {
      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      expect(
        screen.queryByLabelText(/email/i) ||
          screen.queryByPlaceholderText(/email/i) ||
          screen.queryByRole("textbox", { name: /email/i }) ||
          screen.queryByTestId("login-email-input")
      ).toBeInTheDocument();

      expect(
        screen.queryByLabelText(/password|contraseña/i) ||
          screen.queryByPlaceholderText(/password|contraseña/i) ||
          screen.queryByTestId("login-password-input")
      ).toBeInTheDocument();

      expect(
        screen.queryByRole("button", { name: /entrar|iniciar sesión|login|sign in/i }) ||
          screen.queryByTestId("login-submit-button")
      ).toBeInTheDocument();
    });

    it("submits credentials to remote mobile-auth client, saves session with exact tokens/user, and shows local Summary route on success", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockAuthResponse,
      } as Response);

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      fireEvent.change(getEmailInput(), { target: { value: "firstlogin@buckets.test" } });
      fireEvent.change(getPasswordInput(), { target: { value: "secret123" } });
      fireEvent.click(getSubmitButton());

      // Verify remote mobile-auth client boundary was called with login credentials
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.stringMatching(/\/api\/mobile\/auth\/login/),
          expect.objectContaining({
            method: "POST",
            body: expect.stringContaining("firstlogin@buckets.test"),
          })
        );
      });

      // Verify SecureSession.saveSession called with exactly the returned values
      await waitFor(() => {
        expect(SecureSession.saveSession).toHaveBeenCalledWith({
          accessToken: mockAuthResponse.accessToken,
          refreshToken: mockAuthResponse.refreshToken,
          user: mockAuthResponse.user,
        });
      });

      // Verify local Summary route is shown
      await waitFor(() => {
        expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      });
      expect(screen.getByTestId("mobile-dashboard-shell")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-login-screen")).not.toBeInTheDocument();

      fetchSpy.mockRestore();
    });

    it("keeps tokens out of storage and shows a generic error on login failure (401)", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid credentials" }),
      } as Response);

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      fireEvent.change(getEmailInput(), { target: { value: "wrong@buckets.test" } });
      fireEvent.change(getPasswordInput(), { target: { value: "wrongpass" } });
      fireEvent.click(getSubmitButton());

      // Verify generic error message is displayed
      await waitFor(() => {
        const errorElement =
          screen.queryByRole("alert") ||
          screen.queryByText(/invalid|incorrect|error|falló|credenciales/i) ||
          screen.queryByTestId("login-error");
        expect(errorElement).toBeInTheDocument();
      });

      // Verify SecureSession.saveSession was NOT called (tokens kept out of storage)
      expect(SecureSession.saveSession).not.toHaveBeenCalled();

      // Verify remains on login screen and does not navigate to summary
      expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
      expect(screen.queryByTestId("route-summary")).not.toBeInTheDocument();

      fetchSpy.mockRestore();
    });

    it("keeps tokens out of storage and shows a generic error on network failure", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(
        new Error("Network connection error")
      );

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      fireEvent.change(getEmailInput(), { target: { value: "firstlogin@buckets.test" } });
      fireEvent.change(getPasswordInput(), { target: { value: "secret123" } });
      fireEvent.click(getSubmitButton());

      // Verify generic error message is displayed
      await waitFor(() => {
        const errorElement =
          screen.queryByRole("alert") ||
          screen.queryByText(/invalid|incorrect|error|falló|credenciales/i) ||
          screen.queryByTestId("login-error");
        expect(errorElement).toBeInTheDocument();
      });

      // Verify SecureSession.saveSession was NOT called (tokens kept out of storage)
      expect(SecureSession.saveSession).not.toHaveBeenCalled();

      // Verify remains on login screen
      expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();

      fetchSpy.mockRestore();
    });
  });
});
