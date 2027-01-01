import type { AccountAction } from "@/components/account-card";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeNotificationsPage } from "@/features/notifications/native-page";
import React, {
  useEffect,
  useCallback,
  useState,
  useRef,
  useMemo,
  type ReactNode,
} from "react";
import { useNotificationCapture } from "@/lib/offline/use-notification-capture";
import { isCapacitorClient } from "@/lib/offline/submit";
import { SecureSession } from "@/lib/mobile/secure-session";
import { ReportsPage } from "@/features/reports/page";
import { AppNavigation } from "@/features/shell/app-navigation";
import { ContactsWorkspace } from "@/features/contacts/page";
import { RulesPage } from "@/features/rules/page";
import { InstallmentsPage } from "@/features/installments/page";
import { MovementHistory } from "@/features/movements/history";
import { SharedMovementForm } from "@/features/movements/shared-form";
import { createMovementFeatureClient } from "@/features/movements/transport";
import type { MovementOptions } from "@/features/movements/command";
import { createFeatureClient } from "@/features/shared/client";
import { NativeAccountCreate, NativeAccountDetail } from "./account-workspace";
import { IndexedDbOutboxRepository, type OutboxEntry } from "@/lib/offline/outbox";
import { syncOutbox } from "@/lib/offline/sync";
import { getMobileApiBaseUrl } from "./auth-client";
import { createNativeMovementTransport } from "./movement-transport";
import { MobileOverview, type MobileOverviewData } from "./overview";
import { NativeBucketCreate, NativeBucketDetail } from "./bucket-workspace";
import { NativeRecurringWorkspace, NativeRecoveryWorkspace } from "./recurring-workspace";
import { NativeRecentMovements } from "./recent-movements";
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
  | "register"
  | "history"
  | "movements"
  | "notifications"
  | "reports"
  | "contacts"
  | "rules"
  | "installments"
  | "currentAccount"
  | "accountDetail"
  | "bucketDetail"
  | "recurring"
  | "recoveries"
  | "login";

export interface MobileShellProps {
  initialRoute?: MobileShellRoute;
}

const supportedNativeLinks = new Set([
  "/", "/cuentas", "/buckets", "/movimientos", "/movimientos/nuevo", "/historial",
  "/notificaciones", "/reportes", "/contactos", "/cuenta-corriente",
  "/reglas", "/cuotas",
  "/recurrentes", "/recuperos",
]);

function routeFromPath(pathname: string): MobileShellRoute | undefined {
  const routes: Record<string, MobileShellRoute> = {
    "/": "summary",
    "/cuentas": "accounts",
    "/buckets": "buckets",
    "/movimientos": "register",
    "/movimientos/nuevo": "register",
    "/historial": "history",
    "/notificaciones": "notifications",
    "/reportes": "reports",
    "/contactos": "contacts",
    "/cuenta-corriente": "currentAccount",
    "/reglas": "rules",
    "/cuotas": "installments",
    "/recurrentes": "recurring",
    "/recuperos": "recoveries",
  };
  return routes[pathname];
}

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
  const [historyVisit, setHistoryVisit] = useState(0);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [selectedAccountAction, setSelectedAccountAction] = useState<AccountAction | undefined>(undefined);
  const [selectedBucketId, setSelectedBucketId] = useState<string | null>(null);
  const [overviewRefreshVersion, setOverviewRefreshVersion] = useState(0);
  const [overviewSnapshot, setOverviewSnapshot] = useState<{
    userId: string;
    data: MobileOverviewData;
  } | null>(null);
  const [movementOptions, setMovementOptions] = useState<MovementOptions | null>(null);
  const [optionsStatus, setOptionsStatus] = useState<"loading" | "error" | "ready">("loading");
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [pendingSnapshot, setPendingSnapshot] = useState<{ ownerUserId: string; entries: OutboxEntry[] } | null>(null);
  const [pendingRefreshErrorOwner, setPendingRefreshErrorOwner] = useState<string | null>(null);
  const [syncFailed, setSyncFailed] = useState(false);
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
  const movementClient = useMemo(
    () => createMovementFeatureClient(featureClient),
    [featureClient],
  );
  const outbox = useMemo(() => new IndexedDbOutboxRepository(), []);
  const ownerUserId = localSession?.user.id;
  const pendingOwnerRef = useRef(ownerUserId);
  pendingOwnerRef.current = ownerUserId;
  const pendingMovements = pendingSnapshot && pendingSnapshot.ownerUserId === ownerUserId
    ? pendingSnapshot.entries
    : [];
  const [workspaceOptionsState, setWorkspaceOptionsState] = useState<{
    client: typeof featureClient;
    ownerUserId: string;
    options: Awaited<ReturnType<typeof featureClient.featureOptions>> | null;
    status: "loading" | "error" | "ready";
  } | null>(null);
  const workspaceOptionsStateRef = useRef(workspaceOptionsState);
  workspaceOptionsStateRef.current = workspaceOptionsState;
  const workspaceIdentity = useRef({
    client: featureClient,
    ownerUserId,
    generation: 0,
    request: 0,
  });
  if (workspaceIdentity.current.client !== featureClient || workspaceIdentity.current.ownerUserId !== ownerUserId) {
    workspaceIdentity.current = {
      client: featureClient,
      ownerUserId,
      generation: workspaceIdentity.current.generation + 1,
      request: 0,
    };
  }
  const currentWorkspaceOptions = workspaceOptionsState?.client === featureClient &&
    workspaceOptionsState.ownerUserId === ownerUserId
    ? workspaceOptionsState
    : null;
  const workspaceOptions = currentWorkspaceOptions?.options ?? null;
  const workspaceOptionsError = currentWorkspaceOptions?.status === "error";
  const overviewForUser = overviewSnapshot && overviewSnapshot.userId === ownerUserId
    ? overviewSnapshot.data
    : undefined;
  const captureOverview = useCallback((data: MobileOverviewData) => {
    if (ownerUserId) setOverviewSnapshot({ userId: ownerUserId, data });
  }, [ownerUserId]);

  useEffect(() => {
    if (currentRoute !== "register" || !ownerUserId) return;
    let active = true;
    setOptionsStatus("loading");
    void movementClient.options().then((options) => {
      if (!active) return;
      setMovementOptions(options);
      setOptionsStatus("ready");
    }).catch(() => {
      if (!active) return;
      setOptionsStatus("error");
    });
    return () => { active = false; };
  }, [currentRoute, movementClient, optionsAttempt, ownerUserId]);

  const refreshWorkspaceOptions = useCallback(async () => {
    if (!ownerUserId) return;
    const identity = workspaceIdentity.current;
    const request = ++identity.request;
    const isCurrent = () => workspaceIdentity.current === identity && identity.request === request;
    const previousState = workspaceOptionsStateRef.current;
    const existingOptions = previousState?.client === featureClient &&
      previousState.ownerUserId === ownerUserId
      ? previousState.options
      : null;
    setWorkspaceOptionsState({ client: featureClient, ownerUserId, options: existingOptions, status: "loading" });
    try {
      const options = await featureClient.featureOptions({});
      if (isCurrent()) setWorkspaceOptionsState({ client: featureClient, ownerUserId, options, status: "ready" });
    } catch {
      if (isCurrent()) setWorkspaceOptionsState({ client: featureClient, ownerUserId, options: existingOptions, status: "error" });
    }
  }, [featureClient, ownerUserId]);
  useEffect(() => {
    if (currentRoute === "recurring" || currentRoute === "recoveries")
      void refreshWorkspaceOptions();
  }, [currentRoute, refreshWorkspaceOptions]);

  useEffect(() => {
    if (!ownerUserId) {
      setPendingSnapshot(null);
      setPendingRefreshErrorOwner(null);
      return;
    }
    let active = true;
    const refresh = async () => {
      try {
        const entries = await outbox.pending(ownerUserId);
        if (active) {
          setPendingSnapshot({ ownerUserId, entries });
          setPendingRefreshErrorOwner(null);
        }
      } catch {
        if (active) setPendingRefreshErrorOwner(ownerUserId);
      }
    };
    const sync = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      try {
        const result = await syncOutbox(outbox, async (entry) => {
          await movementClient.create(entry.payload as Parameters<typeof movementClient.create>[0]);
        }, ownerUserId);
        if (active) setSyncFailed(result.failed > 0);
      } catch {
        if (active) setSyncFailed(true);
      }
      await refresh();
    };
    const onOnline = () => void sync();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void sync();
    };
    void refresh();
    void sync();
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [movementClient, outbox, ownerUserId]);

  const movementTransport = useMemo(() => {
    if (!ownerUserId) return undefined;
    const transport = createNativeMovementTransport({
      client: movementClient,
      outbox,
      ownerUserId,
      isCapacitor: isCapacitorClient,
      isOnline: () => typeof navigator === "undefined" || navigator.onLine,
    });
    return {
      ...transport,
      create: async (...args: Parameters<typeof transport.create>) => {
        const result = await transport.create(...args);
        void outbox.pending(ownerUserId).then((entries) => {
          if (pendingOwnerRef.current === ownerUserId) {
            setPendingSnapshot({ ownerUserId, entries });
            setPendingRefreshErrorOwner(null);
          }
        }).catch(() => {
          if (pendingOwnerRef.current === ownerUserId) setPendingRefreshErrorOwner(ownerUserId);
        });
        return result;
      },
    };
  }, [movementClient, outbox, ownerUserId]);

  const navigate = (href: string) => {
    const url = new URL(href, window.location.href);
    const route = routeFromPath(url.pathname);
    if (url.origin !== window.location.origin) return;
    const accountDetailMatch = url.pathname.match(/^\/accounts\/([^/]+)$/);
    const bucketDetailMatch = url.pathname.match(/^\/buckets\/([^/]+)$/);
    if (accountDetailMatch) {
      setSelectedAccountAction(undefined);
      setSelectedAccountId(decodeURIComponent(accountDetailMatch[1]));
      setCurrentRoute("accountDetail");
    } else if (bucketDetailMatch) {
      setSelectedBucketId(decodeURIComponent(bucketDetailMatch[1]));
      setCurrentRoute("bucketDetail");
    } else if (route) {
      if (route === "history" || route === "movements") setHistoryVisit((visit) => visit + 1);
      setCurrentRoute(route);
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    window.scrollTo(0, 0);
  };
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
      <main data-testid="mobile-login-screen" className="app-surface flex min-h-screen items-center justify-center px-5 py-24">
        <Card className="w-full max-w-md">
        <CardHeader><CardTitle className="text-2xl">Iniciar sesión</CardTitle><p className="text-sm text-muted-foreground">Volvé a tus cuentas y sobres.</p></CardHeader>
        <CardContent><form className="grid gap-5" onSubmit={handleLoginSubmit}>
          <div>
            <Label htmlFor="login-email">Email</Label>
            <Input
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
            <Label htmlFor="login-password">Contraseña</Label>
            <Input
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
          <Button
            className="w-full"
            type="submit"
            data-testid="login-submit-button"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Ingresando..." : "Iniciar sesión"}
          </Button>
        </form></CardContent></Card>
      </main>
    );
  }

  return (
    <div data-testid="mobile-dashboard-shell">
      <main
        className="app-main app-surface"
        onClick={(event) => {
          const target =
            event.target instanceof Element ? event.target.closest("a") : null;
          if (!target) return;
          const url = new URL(
            target.getAttribute("href") ?? "",
            window.location.href,
          );
          if (url.origin === window.location.origin) {
            event.preventDefault();
            navigate(`${url.pathname}${url.search}`);
          }
        }}
      >
        {currentRoute === "reports" && <ReportsPage client={featureClient} />}
        {(currentRoute === "contacts" || currentRoute === "currentAccount") && (
          <ContactsWorkspace client={featureClient} />
        )}
        {currentRoute === "rules" && <RulesPage client={featureClient} />}
        {currentRoute === "installments" && (
          <InstallmentsPage client={featureClient} />
        )}
        {currentRoute === "buckets" && <div className="buckets-heading-row native-bucket-heading">
          <div className="buckets-page-heading"><h1>Sobres</h1></div>
          <NativeBucketCreate client={featureClient} onCreated={() => setOverviewRefreshVersion((value) => value + 1)} />
        </div>}
        {localSession &&
          ["summary", "accounts", "buckets"].includes(currentRoute) && (
            <MobileOverview
              client={featureClient}
              userId={localSession.user.id}
              route={currentRoute}
              refreshVersion={overviewRefreshVersion}
              onOverview={captureOverview}
              onSelectAccount={(id) => { setSelectedAccountAction(undefined); setSelectedAccountId(id); setCurrentRoute("accountDetail"); }}
              onAccountAction={(id, action) => { setSelectedAccountAction(action); setSelectedAccountId(id); setCurrentRoute("accountDetail"); }}
              onSelectBucket={(id) => { setSelectedBucketId(id); setCurrentRoute("bucketDetail"); }}
            />
          )}
        {currentRoute === "accounts" && <NativeAccountCreate client={featureClient} onCreated={() => setOverviewRefreshVersion((value) => value + 1)} />}
        {currentRoute === "accountDetail" && selectedAccountId && <NativeAccountDetail
          client={featureClient}
          id={selectedAccountId}
          initialAction={selectedAccountAction}
          onBack={() => navigate("/cuentas")}
          onRefresh={() => setOverviewRefreshVersion((value) => value + 1)}
          onArchive={() => navigate("/cuentas")}
        />}
        {currentRoute === "bucketDetail" && selectedBucketId && <NativeBucketDetail
          client={featureClient}
          id={selectedBucketId}
          accounts={overviewForUser?.accounts ?? []}
          buckets={overviewForUser?.buckets ?? []}
          onBack={() => navigate("/buckets")}
          onRefresh={() => setOverviewRefreshVersion((value) => value + 1)}
          onArchive={() => navigate("/buckets")}
        />}
        {currentRoute === "summary" && (
          <div data-testid="route-summary">Summary</div>
        )}
        {currentRoute === "accounts" && (
          <div data-testid="route-accounts">Accounts</div>
        )}
        {currentRoute === "buckets" && (
          <div data-testid="route-buckets">Buckets</div>
        )}
        {(currentRoute === "history" || currentRoute === "movements") && (
          <div data-testid="route-movements">
            <div data-testid={currentRoute === "history" ? "route-history" : undefined} />
            <MovementHistory key={historyVisit} client={featureClient} initialSearch={window.location.search} />
          </div>
        )}
        {currentRoute === "register" && movementTransport && (
          <section data-testid="route-register" className="space-y-4">
            <h1 className="text-2xl font-semibold">Registrar movimiento</h1>
            <p role="status">
              {pendingMovements.length > 0
                ? `${pendingMovements.length} movimiento(s) pendiente(s) de sincronización.`
                : "Sin movimientos pendientes de sincronización."}
            </p>
            {syncFailed && <p role="alert">No se pudieron sincronizar todos los movimientos pendientes. Se reintentará al recuperar la conexión.</p>}
            {pendingRefreshErrorOwner === ownerUserId && <p role="alert">No se pudo actualizar el estado de sincronización.</p>}
            {pendingMovements.map((entry) => (
              <p key={entry.clientMutationId} data-testid="pending-movement">
                {entry.status === "failed" ? "Error; se reintentará" : "Pendiente"}
                {entry.lastError ? ` · ${entry.lastError}` : ""}
              </p>
            ))}
            <SharedMovementForm
              paymentClient={featureClient}
              onPaymentSaved={() => {
                setOverviewRefreshVersion(value => value + 1);
                // Refresh in the background so loading options doesn't unmount
                // the confirmed receipt or its reversal controls.
                const generation = authGeneration.current;
                void movementClient.options().then(options => {
                  if (authGeneration.current === generation) setMovementOptions(options);
                }).catch(() => {});
              }}
              ownerId={ownerUserId ?? undefined}
              options={movementOptions}
              optionsStatus={optionsStatus}
              onRefresh={() => setOptionsAttempt((attempt) => attempt + 1)}
              transport={movementTransport}
              origin="mobile"
            />
            <NativeRecentMovements key={overviewRefreshVersion} client={featureClient} />
          </section>
        )}
        {currentRoute === "notifications" && (
          <div data-testid="route-notifications">
            {localSession && (
              <NativeNotificationsPage
                userId={localSession.user.id}
                client={featureClient}
              />
            )}
          </div>
        )}
        {(currentRoute === "recurring" || currentRoute === "recoveries") && workspaceOptionsError && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-3">
            <span>No se pudieron cargar las cuentas y buckets.</span>
            <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => void refreshWorkspaceOptions()}>Reintentar</button>
          </div>
        )}
        {currentRoute === "recurring" && (
          <NativeRecurringWorkspace
            client={featureClient}
            accounts={workspaceOptions?.accounts ?? []}
            buckets={workspaceOptions?.buckets ?? []}
            onRefresh={() => setOverviewRefreshVersion((value) => value + 1)}
          />
        )}
        {currentRoute === "recoveries" && localSession && (
          <NativeRecoveryWorkspace
            client={featureClient}
            userId={localSession.user.id}
            accounts={workspaceOptions?.accounts ?? []}
            onRefresh={() => setOverviewRefreshVersion((value) => value + 1)}
          />
        )}
      </main>
      {(() => {
        return <AppNavigation
          tools={<Button type="button" variant="ghost" className="a-toolbar-signout" data-testid="logout-button" aria-label="Cerrar sesión" onClick={handleLogout} disabled={isLoggingOut}>{isLoggingOut ? "Cerrando…" : "Salir"}</Button>}
          pathname={window.location.pathname}
          itemFilter={({ href, label }) => supportedNativeLinks.has(href) || label === "Recuperos"}
          onSignOut={handleLogout}
          renderLink={({ href, label, children, className, onClick, "aria-current": ariaCurrent, "aria-label": ariaLabel }) => {
            const destination = label === "Recuperos" ? "/recuperos" : href;
            return (
              <a
                aria-current={ariaCurrent}
                aria-label={ariaLabel}
                href={destination}
                className={className}
                onClick={(event) => {
                  event.preventDefault();
                  onClick?.();
                  navigate(destination);
                }}
              >
                {children}
              </a>
            );
          }}
        />;
      })()}
    </div>
  );
}
