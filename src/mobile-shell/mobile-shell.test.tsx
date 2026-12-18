/**
 * @vitest-environment jsdom
 */
import React from "react";
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { SecureSession, type MobileSecureSession } from "@/lib/mobile/secure-session";
import { IndexedDbOutboxRepository } from "@/lib/offline/outbox";
import { logoutSession, readSession, refreshSession } from "./session-lifecycle";
import { MobileShell } from "./shell";
import { ContextHistoryLink } from "@/features/movements/context-history-link";
import { contextualHistoryHref } from "@/features/movements/filters";

// Mock SecureSession native plugin
vi.mock("@/lib/mobile/secure-session", () => ({
  SecureSession: {
    getSession: vi.fn(),
    saveSession: vi.fn(),
    clearSession: vi.fn(),
  },
}));

vi.mock("./overview", () => ({
  MobileOverview: ({ route, onSelectAccount, onSelectBucket }: {
    route: string;
    onSelectAccount?: (id: string) => void;
    onSelectBucket?: (id: string) => void;
  }) => (
    <div>
      {route === "accounts" && <button type="button" onClick={() => onSelectAccount?.("account-1")}>Select test account</button>}
      {route === "buckets" && <button type="button" onClick={() => onSelectBucket?.("bucket-1")}>Select test bucket</button>}
    </div>
  ),
}));

vi.mock("./bucket-workspace", () => ({
  NativeBucketCreate: () => null,
  NativeBucketDetail: ({ id }: { id: string }) => <div data-testid="native-bucket-detail">Bucket {id}<ContextHistoryLink kind="bucket" id={id === "bucket-1" ? "00000000-0000-4000-8000-000000000002" : id} /></div>,
}));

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
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.mocked(readSession).mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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
      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Cuentas" }));
      expect(screen.getByTestId("route-accounts")).toBeInTheDocument();
      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Sobres" }));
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

    it("opens the shared movement form from the summary action and resets scroll", async () => {
      render(<MobileShell initialRoute="summary" />);
      fireEvent.click(await screen.findByRole("link", { name: "Registrar movimiento" }));
      expect(await screen.findByTestId("route-register")).toBeInTheDocument();
      expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it("navigates between supported routes via shared navigation", async () => {
      render(<MobileShell initialRoute="summary" />);

      await waitFor(() => {
        expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      });

      // Navigate to Accounts
      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Cuentas" }));
      expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
      await waitFor(() => {
        expect(screen.getByTestId("route-accounts")).toBeInTheDocument();
      });

      // Navigate to Buckets
      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Sobres" }));
      await waitFor(() => {
        expect(screen.getByTestId("route-buckets")).toBeInTheDocument();
      });

      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Historial" }));
      await waitFor(() => expect(screen.getByTestId("route-history")).toBeInTheDocument());
    });

    it("opens the selected bucket's native detail instead of leaving the list as the destination", async () => {
      render(<MobileShell initialRoute="buckets" />);

      fireEvent.click(await screen.findByRole("button", { name: "Select test bucket" }));

      expect(await screen.findByTestId("native-bucket-detail")).toHaveTextContent("bucket-1");
    });

    it("opens contextual history inside the shell, goes back to the same bucket and clears it from the main tab", async () => {
      const bucketId = "00000000-0000-4000-8000-000000000002";
      const otherId = "00000000-0000-4000-8000-000000000003";
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://localhost:3000");
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({
        ok: true, status: 200, json: async () => ({ data: { accounts: [], buckets: [], rows: [], count: 0, page: 0, totals: [] } }),
      }) as Response);
      render(<MobileShell initialRoute="buckets" />);
      fireEvent.click(await screen.findByRole("button", { name: "Select test bucket" }));
      fireEvent.click(await screen.findByRole("link", { name: "Buscar y exportar movimientos" }));
      expect(window.location.search).toContain(`bucketId=${bucketId}`);
      const history = await screen.findByTestId("route-movements");
      const second = document.createElement("a");
      second.href = contextualHistoryHref("bucket", otherId);
      history.appendChild(second);
      fireEvent.click(second);
      expect(screen.getByRole("link", { name: "Volver al sobre" })).toHaveAttribute("href", `/buckets/${otherId}`);
      fireEvent.click(screen.getByRole("link", { name: "Volver al sobre" }));
      expect(await screen.findByTestId("native-bucket-detail")).toHaveTextContent(otherId);
      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Historial" }));
      await screen.findByTestId("route-history");
      expect(screen.queryByRole("link", { name: "Volver al sobre" })).not.toBeInTheDocument();
      expect(window.location.search).not.toContain("bucketId=");
    });

    it("uses the shared mobile navigation and routes Register and History to distinct real screens", async () => {
      render(<MobileShell initialRoute="summary" />);
      await screen.findByTestId("route-summary");

      fireEvent.click(screen.getByRole("link", { name: "Registrar movimiento" }));
      await screen.findByTestId("route-register");

      fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: "Historial" }));
      await screen.findByTestId("route-history");
    });

    it("mounts the recent 50-movement workspace on Register", async () => {
      vi.mocked(refreshSession).mockResolvedValue(mockSession);
      vi.mocked(readSession).mockResolvedValue(mockSession);
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://localhost:3000");
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as { operation: string };
        const data = request.operation === "featureOptions"
          ? { accounts: [], buckets: [], contacts: [], fxRateUsdArs: null }
          : { rows: [], count: 0, page: 0, accounts: [], buckets: [], totals: [] };
        return { ok: true, status: 200, json: async () => ({ data }) } as Response;
      });
      render(<MobileShell initialRoute="summary" />);
      await screen.findByTestId("route-summary");
      fireEvent.click(screen.getByRole("link", { name: "Registrar movimiento" }));

      expect(await screen.findByText("Todavía no hay movimientos recientes.")).toBeInTheDocument();
      expect(fetchSpy).toHaveBeenCalledWith("https://localhost:3000/api/features", expect.objectContaining({ body: expect.stringContaining('"operation":"history"') }));
      expect(fetchSpy).toHaveBeenCalledWith("https://localhost:3000/api/features", expect.objectContaining({ body: expect.stringContaining('"page":0') }));
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    });

    it.each([
      { route: "contacts" as const, path: "/contactos" },
      { route: "currentAccount" as const, path: "/cuenta-corriente" },
    ])("renders the real current-account workspace for $path", async ({ route }) => {
      vi.mocked(readSession).mockResolvedValue(mockSession);
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as { operation: string };
        const data = request.operation === "contactsWorkspace"
          ? { contacts: [], detail: null, legacy: [] }
          : request.operation === "featureOptions"
            ? { accounts: [], buckets: [], contacts: [], fxRateUsdArs: null }
            : [];
        return { ok: true, status: 200, json: async () => ({ data }) } as Response;
      });
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://localhost:3000");

      render(<MobileShell initialRoute={route === "currentAccount" ? "summary" : route} />);
      if (route === "currentAccount") {
        await screen.findByTestId("route-summary");
        fireEvent.click(screen.getByRole("button", { name: "Más" }));
        fireEvent.click(within(screen.getByRole("region", { name: "Más opciones" })).getByRole("link", { name: "Cuenta corriente" }));
      }

      expect(await screen.findByRole("heading", { name: "Cuenta corriente compartida" })).toBeInTheDocument();
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith("https://localhost:3000/api/features", expect.objectContaining({ body: expect.stringContaining('"operation":"contactsWorkspace"') }));
      });
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    });

    it("does not publish delayed workspace options from a previous authenticated owner", async () => {
      const firstSession = mockSession;
      const secondSession: MobileSecureSession = {
        ...mockSession,
        accessToken: "second-user-access-token",
        refreshToken: "second-user-refresh-token",
        user: { id: "user-456", email: "second@buckets.test", name: "Second User" },
      };
      let storedSession: MobileSecureSession | null = firstSession;
      vi.mocked(readSession).mockImplementation(async () => storedSession);
      vi.mocked(refreshSession).mockImplementation(async () => storedSession);
      vi.mocked(logoutSession).mockImplementation(async () => { storedSession = null; });
      const deferredOptions = new Map<string, { resolve: (response: Response) => void }>();
      const featureOptionsCalls: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        if (String(input).endsWith("/api/mobile/auth/login")) {
          storedSession = secondSession;
          return {
            ok: true,
            status: 200,
            json: async () => ({ accessToken: secondSession.accessToken, refreshToken: secondSession.refreshToken, user: secondSession.user }),
          } as Response;
        }
        const token = new Headers(init?.headers).get("Authorization") ?? "";
        const request = JSON.parse(String(init?.body)) as { operation: string };
        if (request.operation === "featureOptions") {
          const owner = token.includes(secondSession.accessToken) ? "second" : "first";
          featureOptionsCalls.push(owner);
          return new Promise<Response>((resolve) => deferredOptions.set(owner, { resolve }));
        }
        const data = request.operation === "recurrentRuleList" || request.operation === "recurrentRuleListReminders"
          ? []
          : { accounts: [], buckets: [], contacts: [], fxRateUsdArs: null };
        return { ok: true, status: 200, json: async () => ({ data }) } as Response;
      });
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://localhost:3000");

      render(<MobileShell initialRoute="summary" />);
      await screen.findByTestId("route-summary");
      fireEvent.click(screen.getByRole("button", { name: "Más" }));
      fireEvent.click(within(screen.getByRole("region", { name: "Más opciones" })).getByRole("link", { name: "Recurrentes" }));
      await waitFor(() => expect(featureOptionsCalls).toContain("first"));

      fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
      await screen.findByTestId("mobile-login-screen");
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: secondSession.user.email } });
      fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "secret123" } });
      fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
      await screen.findByTestId("route-summary");
      fireEvent.click(screen.getByRole("button", { name: "Más" }));
      fireEvent.click(within(screen.getByRole("region", { name: "Más opciones" })).getByRole("link", { name: "Recurrentes" }));
      await waitFor(() => expect(featureOptionsCalls).toContain("second"));

      await act(async () => {
        deferredOptions.get("second")!.resolve({
          ok: true, status: 200,
          json: async () => ({ data: { accounts: [{ id: "account-b", name: "Account B", currency: "ARS", type: "bank" }], buckets: [], contacts: [], fxRateUsdArs: null } }),
        } as Response);
      });
      expect(await screen.findByRole("option", { name: "Account B" })).toBeInTheDocument();

      await act(async () => {
        deferredOptions.get("first")!.resolve({
          ok: true, status: 200,
          json: async () => ({ data: { accounts: [{ id: "account-a", name: "Account A", currency: "ARS", type: "bank" }], buckets: [], contacts: [], fxRateUsdArs: null } }),
        } as Response);
      });

      expect(screen.getByRole("option", { name: "Account B" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "Account A" })).not.toBeInTheDocument();
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    });

    it("reports an outbox refresh failure without marking a successful sync as failed", async () => {
      vi.mocked(readSession).mockResolvedValue(mockSession);
      vi.stubEnv("VITE_MOBILE_API_BASE_URL", "https://localhost:3000");
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as { operation: string };
        const data = request.operation === "featureOptions"
          ? { accounts: [], buckets: [], contacts: [], fxRateUsdArs: null }
          : { rows: [], count: 0, page: 0, accounts: [], buckets: [], totals: [] };
        return { ok: true, status: 200, json: async () => ({ data }) } as Response;
      });
      let reads = 0;
      const pendingSpy = vi.spyOn(IndexedDbOutboxRepository.prototype, "pending").mockImplementation(async () => {
        reads += 1;
        if (reads === 3) throw new Error("IndexedDB read unavailable");
        return [];
      });

      render(<MobileShell initialRoute="register" />);

      expect(await screen.findByTestId("route-register")).toBeInTheDocument();
      expect(await screen.findByText("No se pudo actualizar el estado de sincronización.")).toBeInTheDocument();
      expect(screen.queryByText(/No se pudieron sincronizar todos los movimientos/)).not.toBeInTheDocument();
      pendingSpy.mockRestore();
    });

    it("exposes real recurring and recovery workspaces while omitting unsupported OAuth destinations", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [] }),
        } as Response;
      });
      render(<MobileShell initialRoute="summary" />);
      await screen.findByTestId("route-summary");
      fireEvent.click(screen.getByRole("button", { name: "Más" }));
      const moreMenu = within(screen.getByRole("region", { name: "Más opciones" }));

      expect(moreMenu.queryByRole("link", { name: "Vincular Google" })).not.toBeInTheDocument();
      expect(moreMenu.queryByRole("link", { name: "Conexiones" })).not.toBeInTheDocument();
      fireEvent.click(moreMenu.getByRole("link", { name: "Recurrentes" }));
      expect(await screen.findByRole("heading", { name: "Recurrentes" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Más" }));
      fireEvent.click(within(screen.getByRole("region", { name: "Más opciones" })).getByRole("link", { name: "Recuperos" }));
      expect(await screen.findByRole("heading", { name: "Recuperos" })).toBeInTheDocument();
      fetchSpy.mockRestore();
    });
  });

  describe("Local shell navigation", () => {
    it("boots and navigates between summary, accounts, and buckets without requiring SSR", async () => {
      vi.mocked(refreshSession).mockResolvedValue(mockSession);

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        throw new Error("Network unavailable: mobile shell navigation must be completely offline-capable");
      });

      render(<MobileShell initialRoute="summary" />);

      // Summary route renders offline without network call
      await waitFor(() => {
        expect(screen.getByTestId("route-summary")).toBeInTheDocument();
      });

      const navTargets = [
        { link: "Cuentas", testId: "route-accounts" },
        { link: "Sobres", testId: "route-buckets" },
      ];

      for (const target of navTargets) {
        fireEvent.click(within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole("link", { name: target.link }));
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
