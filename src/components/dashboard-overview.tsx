"use client";
import { QueryState } from "@/features/shared/query-state";
import { UpcomingReminders } from "@/features/recurring/upcoming";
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
  const overview = api.overview.get.useQuery({ dashboard: true }, {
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
      <QueryState error="No pudimos cargar tu resumen." onRetry={() => void overview.refetch()} />
    );
  }

  return (
    <div className="daily-page">
      <DashboardSettings key={userId} userId={userId} client={webFeatures} settingsPanelPlacement="caller">
        {(preferences, { openSettings, settingsPanel }) => (
          <>
            {settingsPanel}
            {dashboardOverview.data!.accounts.length === 0 && (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                Arrancá creando una cuenta y algunos buckets.
              </div>
            )}
            <DashboardContent
              data={dashboardOverview.data!}
              preferences={preferences}
              settingsAction={<Button type="button" variant="ghost" className="daily-settings" onClick={openSettings} aria-label="Personalizar"><Settings2 aria-hidden="true" className="size-4" /></Button>}
              upcoming={<UpcomingReminders client={webFeatures} />}
              onEditFxRate={async (rate) => {
                await setFxRate.mutateAsync({ rate });
                await overview.refetch();
              }}
            />
            {dashboardOverview.capturedAt && <p className="daily-freshness">{dashboardOverview.source === "snapshot" ? "Sin conexión · resumen guardado" : "Datos actuales del servidor"} · {new Date(dashboardOverview.capturedAt).toLocaleString("es-AR")}</p>}
          </>
        )}
      </DashboardSettings>
    </div>
  );
}
