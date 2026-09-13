import React, { useEffect, useState, type ReactNode } from "react";
import { SecureSession } from "@/lib/mobile/secure-session";
import { mobileAuthClient } from "./auth-client";

export type MobileShellRoute =
  | "summary"
  | "accounts"
  | "buckets"
  | "movements"
  | "notifications"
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
];

/**
 * Local Capacitor web shell entrypoint.
 *
 * Designed as a standalone Vite/React static bundle embeddable by Capacitor
 * without relying on `capacitor.config.ts` server.url or Next.js SSR.
 */
export function MobileShell({ initialRoute = "summary" }: MobileShellProps): ReactNode {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [currentRoute, setCurrentRoute] = useState<MobileShellRoute>(initialRoute);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let mounted = true;
    SecureSession.getSession()
      .then((res) => {
        if (mounted) {
          setIsAuthenticated(Boolean(res?.session));
        }
      })
      .catch(() => {
        if (mounted) {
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

      setIsAuthenticated(true);
      setCurrentRoute("summary");
    } catch {
      setError("Credenciales incorrectas o error de conexión.");
    } finally {
      setIsSubmitting(false);
      setPassword("");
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
      <main>
        {currentRoute === "summary" && <div data-testid="route-summary">Summary</div>}
        {currentRoute === "accounts" && <div data-testid="route-accounts">Accounts</div>}
        {currentRoute === "buckets" && <div data-testid="route-buckets">Buckets</div>}
        {currentRoute === "movements" && <div data-testid="route-movements">Movements</div>}
        {currentRoute === "notifications" && (
          <div data-testid="route-notifications">Notifications</div>
        )}
      </main>
      <nav role="tablist" aria-label="Bottom Navigation">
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
