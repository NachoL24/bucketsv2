import { NativeNotificationsPage } from "@/features/notifications/native-page";
import React, {
  useEffect,
  useState,
  useRef,
  useMemo,
  type ReactNode,
} from "react";
import { useNotificationCapture } from "@/lib/offline/use-notification-capture";
import { isCapacitorClient } from "@/lib/offline/submit";
import { SecureSession } from "@/lib/mobile/secure-session";
import { ReportsPage } from "@/features/reports/page";
import { ContactsWorkspace } from "@/features/contacts/page";
import { RulesPage } from "@/features/rules/page";
import { InstallmentsPage } from "@/features/installments/page";
import { MovementHistory } from "@/features/movements/history";
import { createFeatureClient } from "@/features/shared/client";
import { getMobileApiBaseUrl } from "./auth-client";
import { MobileOverview } from "./overview";
import type { MobileSecureSession } from "@/lib/mobile/secure-session";
import { mobileAuthClient } from "./auth-client";
import {
  logoutSession,
  readSession,
  refreshSession,
} from "./session-lifecycle";

export type MobileShellRoute =
  | "summary"
  | "accounts"
  | "buckets"
  | "movements"
  | "notifications"
  | "reports"
  | "contacts"
  | "rules"
  | "installments"
  | "login";

export interface MobileShellProps {
  initialRoute?: MobileShellRoute;
}

const TABS: { route: MobileShellRoute; label: string }[] = [
  { route: "summary", label: "Summary" },
  { route: "accounts", label: "Accounts" },
  { route: "buckets", label: "Buckets" },
  { route: "movements", label: "Movements" },
  { route: "notifications", label: "Notifications" },
  { route: "installments", label: "Cuotas" },
  { route: "rules", label: "Reglas" },
  { route: "contacts", label: "Contactos" },
  { route: "reports", label: "Reportes" },
];

/**
 * Local Capacitor web shell entrypoint.
 *
 * Designed as a standalone Vite/React static bundle embeddable by Capacitor
 * without relying on `capacitor.config.ts` server.url or Next.js SSR.
 */
export function MobileShell({
  initialRoute = "summary",
}: MobileShellProps): ReactNode {
  const [localSession, setLocalSession] = useState<MobileSecureSession | null>(
    null,
  );
  const authGeneration = useRef(0);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [currentRoute, setCurrentRoute] =
    useState<MobileShellRoute>(initialRoute);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const featureClient = useMemo(
    () =>
      createFeatureClient(async (rotate) => {
        if (!localSession) throw new Error("Iniciá sesión para continuar.");
        const session = rotate ? await refreshSession() : await readSession();
        if (!session || session.user.id !== localSession.user.id)
          throw new Error("Iniciá sesión para continuar.");
        return {
          baseUrl: getMobileApiBaseUrl(),
          accessToken: session.accessToken,
        };
      }),
    [localSession],
  );
  useNotificationCapture(isAuthenticated === true && isCapacitorClient());

  useEffect(() => {
    let mounted = true;
    const generation = authGeneration.current;
    readSession()
      .then((stored) => {
        if (mounted && authGeneration.current === generation && stored) {
          setLocalSession(stored);
          setIsAuthenticated(true);
        }
        return refreshSession();
      })
      .then((session) => {
        if (mounted && authGeneration.current === generation) {
          setLocalSession(session);
          setIsAuthenticated(Boolean(session));
        }
      })
      .catch(() => {
        if (mounted && authGeneration.current === generation) {
          setIsAuthenticated(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const authResponse = await mobileAuthClient.login({
        email: email.trim(),
        password,
      });

      await SecureSession.saveSession({
        accessToken: authResponse.accessToken,
        refreshToken: authResponse.refreshToken,
        user: authResponse.user,
      });

      authGeneration.current += 1;
      setLocalSession({
        accessToken: authResponse.accessToken,
        refreshToken: authResponse.refreshToken,
        user: authResponse.user,
      });
      setIsAuthenticated(true);
      setCurrentRoute("summary");
    } catch {
      setError("Credenciales incorrectas o error de conexión.");
    } finally {
      setIsSubmitting(false);
      setPassword("");
    }
  };

  const handleLogout = async () => {
    authGeneration.current += 1;
    setIsLoggingOut(true);
    try {
      await logoutSession();
    } catch {
      // Local logout must complete even if lifecycle logout encounters a remote error
    } finally {
      setLocalSession(null);
      setIsAuthenticated(false);
      setCurrentRoute(initialRoute);
      setIsLoggingOut(false);
    }
  };

  if (isAuthenticated === null) {
    return null;
  }

  if (!isAuthenticated) {
    return (
      <div data-testid="mobile-login-screen">
        <h2>Iniciar sesión</h2>
        <form onSubmit={handleLoginSubmit}>
          <div>
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              name="email"
              type="email"
              data-testid="login-email-input"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              disabled={isSubmitting}
            />
          </div>
          <div>
            <label htmlFor="login-password">Contraseña</label>
            <input
              id="login-password"
              name="password"
              type="password"
              data-testid="login-password-input"
              placeholder="Contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              disabled={isSubmitting}
            />
          </div>
          {error && (
            <div role="alert" data-testid="login-error">
              {error}
            </div>
          )}
          <button
            type="submit"
            data-testid="login-submit-button"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Ingresando..." : "Iniciar sesión"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div data-testid="mobile-dashboard-shell">
      <header>
        <button
          type="button"
          data-testid="logout-button"
          aria-label="Cerrar sesión"
          onClick={handleLogout}
          disabled={isLoggingOut}
        >
          {isLoggingOut ? "Cerrando sesión..." : "Cerrar sesión"}
        </button>
      </header>
      <main
        onClick={(event) => {
          const target =
            event.target instanceof Element ? event.target.closest("a") : null;
          if (!target) return;
          const url = new URL(
            target.getAttribute("href") ?? "",
            window.location.href,
          );
          const routes: Record<string, MobileShellRoute> = {
            "/historial": "movements",
            "/cuotas": "installments",
            "/reglas": "rules",
            "/cuenta-corriente": "contacts",
            "/reportes": "reports",
            "/cuentas": "accounts",
            "/buckets": "buckets",
            "/movimientos": "movements",
          };
          const route =
            routes[url.pathname] ??
            (url.pathname.startsWith("/accounts/")
              ? "accounts"
              : url.pathname.startsWith("/buckets/")
                ? "buckets"
                : undefined);
          if (url.origin === window.location.origin && route) {
            event.preventDefault();
            window.history.replaceState(
              null,
              "",
              url.search || window.location.pathname,
            );
            setCurrentRoute(route);
          }
        }}
      >
        {currentRoute === "reports" && <ReportsPage client={featureClient} />}
        {currentRoute === "contacts" && (
          <ContactsWorkspace client={featureClient} />
        )}
        {currentRoute === "rules" && <RulesPage client={featureClient} />}
        {currentRoute === "installments" && (
          <InstallmentsPage client={featureClient} />
        )}
        {localSession &&
          ["summary", "accounts", "buckets"].includes(currentRoute) && (
            <MobileOverview
              client={featureClient}
              userId={localSession.user.id}
              route={currentRoute}
            />
          )}
        {currentRoute === "summary" && (
          <div data-testid="route-summary">Summary</div>
        )}
        {currentRoute === "accounts" && (
          <div data-testid="route-accounts">Accounts</div>
        )}
        {currentRoute === "buckets" && (
          <div data-testid="route-buckets">Buckets</div>
        )}
        {currentRoute === "movements" && (
          <div data-testid="route-movements">
            Movements
            <MovementHistory client={featureClient} />
          </div>
        )}
        {currentRoute === "notifications" && (
          <div data-testid="route-notifications">
            Notifications
            {localSession && (
              <NativeNotificationsPage
                userId={localSession.user.id}
                client={featureClient}
              />
            )}
          </div>
        )}
      </main>
      <nav
        role="tablist"
        aria-label="Bottom Navigation"
        style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
      >
        {TABS.map((tab) => (
          <button
            key={tab.route}
            role="tab"
            aria-selected={currentRoute === tab.route}
            onClick={() => setCurrentRoute(tab.route)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
