/**
 * @vitest-environment jsdom
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { SecureSession, type MobileSecureSession } from "@/lib/mobile/secure-session";
import { logoutSession, readSession, refreshSession } from "./session-lifecycle";
import { MobileShell } from "./shell";

// Mock SecureSession native plugin
vi.mock("@/lib/mobile/secure-session", () => ({
  SecureSession: {
    getSession: vi.fn(),
    saveSession: vi.fn(),
    clearSession: vi.fn(),
  },
}));

vi.mock("./overview", () => ({ MobileOverview: () => null }));

// Mock session lifecycle module
vi.mock("./session-lifecycle", () => ({
  refreshSession: vi.fn(),
  logoutSession: vi.fn(),
  readSession: vi.fn(),
  mobileSessionLifecycle: {
    refreshSession: vi.fn(),
    logout: vi.fn(),
    readSession: vi.fn(),
  },
}));

const mockSession: MobileSecureSession = {
  accessToken: "bkt_mobile_at_1234567890123456789012345678901234567890123",
  refreshToken: "bkt_mobile_rt_1234567890123456789012345678901234567890123",
  user: {
    id: "user-123",
    email: "user@buckets.test",
    name: "Nacho",
  },
};

describe("MobileShell (Local Capacitor Static Bundle)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readSession).mockResolvedValue(null);
  });

  describe("Requirement (1) & (2): Boot session lifecycle refresh guard", () => {
    it("calls lifecycle refreshSession on boot with stored session and only shows dashboard after successful refresh", async () => {
      let resolveRefresh!: (session: MobileSecureSession | null) => void;
      const deferredRefreshPromise = new Promise<MobileSecureSession | null>((resolve) => {
        resolveRefresh = resolve;
      });

      vi.mocked(refreshSession).mockImplementation(() => deferredRefreshPromise);

      render(<MobileShell />);

      // Boot in flight: neither dashboard nor login screen should be visible yet
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mobile-login-screen")).not.toBeInTheDocument();

      // Resolve refresh successfully with stored/rotated session
      resolveRefresh(mockSession);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-dashboard-shell")).toBeInTheDocument();
      });

      expect(refreshSession).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-login-screen")).not.toBeInTheDocument();
    });

    it("shows the local shell before refresh and keeps navigation local", async () => {
      vi.mocked(readSession).mockResolvedValue(mockSession);
      let finish!: (session: MobileSecureSession | null) => void;
      vi.mocked(refreshSession).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      render(<MobileShell />);
      await screen.findByTestId("mobile-dashboard-shell");
      fireEvent.click(screen.getByRole("tab", { name: "Accounts" }));
      expect(screen.getByTestId("route-accounts")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("tab", { name: "Buckets" }));
      expect(screen.getByTestId("route-buckets")).toBeInTheDocument();
      expect(refreshSession).toHaveBeenCalledTimes(1);
      await act(async () => { finish(mockSession); });
    });

    it("does not resurrect a logged-out shell when boot refresh completes late", async () => {
      vi.mocked(readSession).mockResolvedValue(mockSession);
      vi.mocked(logoutSession).mockResolvedValue(undefined);
      let finish!: (session: MobileSecureSession | null) => void;
      vi.mocked(refreshSession).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      render(<MobileShell />);
      await screen.findByTestId("mobile-dashboard-shell");
      fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
      await screen.findByTestId("mobile-login-screen");
      await act(async () => { finish(mockSession); });
      await waitFor(() => expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument());
    });

    it("routes to login screen when lifecycle refreshSession returns null (failed/expired session or no stored session)", async () => {
      vi.mocked(refreshSession).mockResolvedValue(null);

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      expect(refreshSession).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
    });

    it("routes to login screen when lifecycle refreshSession rejects with network or auth error", async () => {
      vi.mocked(refreshSession).mockRejectedValue(new Error("Network connection error during boot refresh"));

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      expect(refreshSession).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
    });
  });

  describe("Requirement (3): Accessible logout control and session lifecycle revocation", () => {
    beforeEach(() => {
      vi.mocked(refreshSession).mockResolvedValue(mockSession);
      vi.mocked(logoutSession).mockResolvedValue(undefined);
    });

    it("renders an accessible logout control on the dashboard and calls lifecycle logout returning to login screen", async () => {
      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-dashboard-shell")).toBeInTheDocument();
      });

      const logoutControl =
        screen.queryByRole("button", { name: /cerrar sesión|logout|sign out|desconectar/i }) ||
        screen.queryByTestId("logout-button");

      expect(logoutControl).toBeInTheDocument();

      fireEvent.click(logoutControl!);

      await waitFor(() => {
        expect(logoutSession).toHaveBeenCalledTimes(1);
      });

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
    });

    it("returns to login screen even if lifecycle logout encounters a network error", async () => {
      vi.mocked(logoutSession).mockRejectedValue(new Error("Network offline during logout"));

      render(<MobileShell />);

      await waitFor(() => {
        expect(screen.getByTestId("mobile-dashboard-shell")).toBeInTheDocument();
      });

      const logoutControl =
        screen.queryByRole("button", { name: /cerrar sesión|logout|sign out|desconectar/i }) ||
        screen.queryByTestId("logout-button");

      expect(logoutControl).toBeInTheDocument();

      fireEvent.click(logoutControl!);

      await waitFor(() => {
        expect(logoutSession).toHaveBeenCalledTimes(1);
      });

      await waitFor(() => {
        expect(screen.getByTestId("mobile-login-screen")).toBeInTheDocument();
      });

      expect(screen.queryByTestId("mobile-dashboard-shell")).not.toBeInTheDocument();
    });
  });

  describe("Route selection for offline routes", () => {
    beforeEach(() => {
      vi.mocked(refreshSession).mockResolvedValue(mockSession);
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

  describe("Zero network / SSR dependency during navigation", () => {
    it("boots and navigates across all offline routes without making network requests or requiring SSR", async () => {
      vi.mocked(refreshSession).mockResolvedValue(mockSession);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        throw new Error("Network unavailable: mobile shell navigation must be completely offline-capable");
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

      // Verify zero network requests were attempted during navigation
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
      vi.mocked(refreshSession).mockResolvedValue(null);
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
