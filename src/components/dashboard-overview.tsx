"use client";
import { NotificationsShortcut } from "@/components/notifications-shortcut";
import { api } from "@/trpc/react";
import {
  useDashboardOverviewCacheBootstrap,
  useDashboardOverviewSnapshot,
} from "@/lib/offline/dashboard-overview-adapter";
import { isCapacitorAndroidClient } from "@/lib/offline/submit";
import { DashboardSettings } from "@/features/dashboard/settings";
import { DashboardContent } from "@/features/dashboard/content";
import { webFeatures } from "@/features/shared/client";
import { FeatureLink } from "@/features/shared/link";
export function DashboardOverview({
  greeting,
  userId,
}: {
  greeting: string;
  userId: string;
}) {
  const isAndroid = isCapacitorAndroidClient();
  const cacheBootstrap = useDashboardOverviewCacheBootstrap(isAndroid, userId);
  const overview = api.overview.get.useQuery(undefined, {
    enabled: cacheBootstrap.queryEnabled,
  });
  const dashboardOverview = useDashboardOverviewSnapshot(
    overview,
    isAndroid,
    userId,
    cacheBootstrap.snapshot,
    cacheBootstrap.settled,
  );

  if (dashboardOverview.isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }
  if (dashboardOverview.error || !dashboardOverview.data) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
        No pudimos cargar tu resumen. Reintentá en unos segundos.
      </div>
    );
  }

  return (
    <div className="space-y-8 motion-safe:animate-[zaos-fade-up_450ms_ease-out_both]">
      <DashboardSettings key={userId} userId={userId} client={webFeatures} settingsPanelPlacement="caller">
        {(preferences, { openSettings, settingsPanel }) => (
          <>
            <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-medium text-primary">Resumen financiero</p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                  {greeting ? `Hola, ${greeting}` : "Tu dinero, claro"}
                </h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  Todo lo importante de tus cuentas y buckets en un solo lugar.
                </p>
                {dashboardOverview.capturedAt && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {dashboardOverview.source === "snapshot"
                      ? "Sin conexión · snapshot offline"
                      : "Datos actuales del servidor"}{" "}
                    · {new Date(dashboardOverview.capturedAt).toLocaleString("es-AR")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <FeatureLink href="/movimientos" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:bg-primary/90">
                  Registrar
                </FeatureLink>
                <button type="button" onClick={openSettings} className="inline-flex min-h-11 items-center rounded-xl border border-input bg-background px-4 text-sm font-medium transition hover:bg-muted">
                  Personalizar
                </button>
                <NotificationsShortcut />
              </div>
            </header>
            {settingsPanel}
            {dashboardOverview.data!.accounts.length === 0 && (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                Arrancá creando una cuenta y algunos buckets.
              </div>
            )}
            <DashboardContent data={dashboardOverview.data!} preferences={preferences} />
          </>
        )}
      </DashboardSettings>
    </div>
  );
}
