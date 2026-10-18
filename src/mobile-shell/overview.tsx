import { DashboardSettings } from "@/features/dashboard/settings";
import { DashboardContent } from "@/features/dashboard/content";
import type { FeatureClient } from "@/features/shared/client";
import React, { useEffect, useState } from "react";
import type { getOverview } from "@/server/services/overview";
import { IndexedDbOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";
import {
  DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
  isDashboardOverview,
  loadDashboardOverviewCache,
} from "@/lib/offline/dashboard-overview-adapter";
import { formatCurrency } from "@/lib/format";
import { getMobileApiBaseUrl } from "./auth-client";
import { refreshSession } from "./session-lifecycle";

type Overview = Awaited<ReturnType<typeof getOverview>>;
const repository = new IndexedDbOverviewSnapshotRepository();

export function MobileOverview({
  userId,
  route,
  client,
}: {
  userId: string;
  route: string;
  client: FeatureClient;
}) {
  const [snapshot, setSnapshot] = useState<{
    userId: string;
    data: Overview;
    capturedAt: string;
    cached: boolean;
  }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const online = () => setAttempt((value) => value + 1);
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const load = async () => {
      const cached = await loadDashboardOverviewCache({
        isAndroid: true,
        userId,
        repository,
      });
      if (cancelled) return;
      if (cached)
        setSnapshot({
          userId,
          data: cached.data as Overview,
          capturedAt: cached.capturedAt,
          cached: true,
        });
      const session = await refreshSession();
      if (!session || session.user.id !== userId || cancelled) return;
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch(
          `${getMobileApiBaseUrl()}/api/mobile/overview`,
          {
            headers: { Authorization: `Bearer ${session.accessToken}` },
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error("Overview unavailable");
        const data: unknown = await response.json();
        if (!isDashboardOverview(data)) throw new Error("Invalid overview");
        if (cancelled) return;
        const capturedAt = new Date().toISOString();
        setSnapshot({
          userId,
          data: data as Overview,
          capturedAt,
          cached: false,
        });
        try {
          await repository.save({
            userId,
            version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
            capturedAt,
            payload: data,
          });
        } catch {
          /* A full cache must not hide live data. */
        }
      } finally {
        clearTimeout(timeout);
      }
    };
    setFailed(false);
    void load().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [userId, attempt]);
  // Do not display an earlier account's data during a user change.
  const current = snapshot?.userId === userId ? snapshot : undefined;
  const retry = (
    <button type="button" onClick={() => setAttempt((value) => value + 1)}>
      Actualizar resumen
    </button>
  );
  if (!current)
    return (
      <div>
        <p role="status">
          {failed
            ? "No hay un resumen guardado. Conectate para cargarlo."
            : "Cargando resumen..."}
        </p>
        {retry}
      </div>
    );
  const { accounts, buckets } = current.data;
  return (
    <section aria-label="Resumen local">
      {retry}
      <p role="status">
        {current.cached ? "Último resumen guardado" : "Resumen actualizado"} ·{" "}
        {new Date(current.capturedAt).toLocaleString("es-AR")}
      </p>
      {route === "summary" && (
        <DashboardSettings key={userId} userId={userId} client={client}>
          {(preferences) => (
            <DashboardContent data={current.data} preferences={preferences} />
          )}
        </DashboardSettings>
      )}
      {route === "accounts" && (
        <div>
          <h2>Cuentas</h2>
          {accounts.map((a) => (
            <p key={a.id}>
              {a.name} · {formatCurrency(a.balance, a.currency)}
            </p>
          ))}
        </div>
      )}
      {route === "buckets" && (
        <div>
          <h2>Buckets</h2>
          {buckets.map((b) => (
            <p key={b.id}>
              {b.name} · {formatCurrency(b.available, b.currency)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
