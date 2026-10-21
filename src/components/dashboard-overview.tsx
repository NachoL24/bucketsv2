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
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
export function DashboardOverview({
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
  const setFxRate = api.user.setFxRate.useMutation();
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
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary">Resumen financiero</p>
                <h1 className="mt-1 text-xl font-semibold tracking-tight">Resumen</h1>
                {dashboardOverview.capturedAt && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {dashboardOverview.source === "snapshot"
                      ? "Sin conexión · snapshot offline"
                      : "Datos actuales del servidor"}{" "}
                    · {new Date(dashboardOverview.capturedAt).toLocaleString("es-AR")}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button type="button" variant="outline" className="min-h-11" onClick={openSettings} aria-label="Personalizar" title="Personalizar resumen">
                  <Settings2 aria-hidden="true" className="size-4" />
                  <span className="sr-only">Personalizar</span>
                </Button>
                <NotificationsShortcut />
              </div>
            </header>
            {settingsPanel}
            {dashboardOverview.data!.accounts.length === 0 && (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                Arrancá creando una cuenta y algunos buckets.
              </div>
            )}
            <DashboardContent
              data={dashboardOverview.data!}
              preferences={preferences}
              onEditFxRate={async (rate) => {
                await setFxRate.mutateAsync({ rate });
                await overview.refetch();
              }}
            />
          </>
        )}
      </DashboardSettings>
    </div>
  );
}
