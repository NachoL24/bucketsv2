import { AccountCard, type AccountAction } from "@/components/account-card";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UpcomingReminders } from "@/features/recurring/upcoming";
import { DashboardSettings } from "@/features/dashboard/settings";
import { DashboardContent } from "@/features/dashboard/content";
import type { FeatureClient } from "@/features/shared/client";
import React, { useEffect, useRef, useState } from "react";
import type { getOverview } from "@/server/services/overview";
import type { DashboardAssignment, DashboardBalanceSheet } from "@/server/services/dashboard-overview";
import { IndexedDbOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";
import {
  DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
  isDashboardOverview,
  loadDashboardOverviewCache,
} from "@/lib/offline/dashboard-overview-adapter";
import { envelopeIcon } from "@/features/dashboard/daily-summary";
import { bucketBudgetBalance, envelopeGroups } from "@/features/buckets/budget-balance";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount } from "@/features/buckets/display-currency";
import { getMobileApiBaseUrl } from "./auth-client";
import { refreshSession } from "./session-lifecycle";

export type MobileOverviewData = Awaited<ReturnType<typeof getOverview>> & { assignment?: DashboardAssignment; balanceSheet?: DashboardBalanceSheet };
type Overview = MobileOverviewData;
const repository = new IndexedDbOverviewSnapshotRepository();

export function MobileOverview({
  userId,
  route,
  client,
  onSelectAccount,
  onAccountAction,
  onSelectBucket,
  onOverview,
  refreshVersion = 0,
}: {
  userId: string;
  route: string;
  client: FeatureClient;
  onSelectAccount?: (id: string) => void;
  onAccountAction?: (id: string, action: AccountAction) => void;
  onSelectBucket?: (id: string) => void;
  onOverview?: (data: Overview) => void;
  refreshVersion?: number;
}) {
  const [snapshot, setSnapshot] = useState<{
    userId: string;
    data: Overview;
    capturedAt: string;
    cached: boolean;
  }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const currentUserId = useRef(userId);
  currentUserId.current = userId;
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
      if (cached) onOverview?.(cached.data as Overview);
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
        onOverview?.(data as Overview);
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
  }, [userId, attempt, refreshVersion, onOverview]);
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
      {route !== "summary" && retry}
      {route === "summary" && (
        <DashboardSettings key={userId} userId={userId} client={client} settingsPanelPlacement="caller">
          {(preferences, { openSettings, settingsPanel }) => (
            <>
            {settingsPanel}
            <DashboardContent
              data={current.data}
              wealthPage={false}
              preferences={preferences}
              settingsAction={<Button variant="ghost" className="daily-settings" aria-label="Personalizar" onClick={openSettings}><Settings2 aria-hidden="true" className="size-4" /></Button>}
              upcoming={<UpcomingReminders client={client} />}
              onEditFxRate={async (rate) => {
                const ownerId = userId;
                if (currentUserId.current !== ownerId) {
                  throw new Error("La sesión cambió. Volvé a intentar.");
                }
                await client.userSetFxRate({ rate });
                if (currentUserId.current === ownerId) {
                  setAttempt((value) => value + 1);
                }
              }}
            />
            </>
          )}
        </DashboardSettings>
      )}
      {route === "accounts" && (
        <div>
          <h2>Cuentas</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{accounts.map(account => <AccountCard key={account.id} account={account}
            renderOpen={children => <button type="button" className="account-card-open" aria-label={`Abrir cuenta ${account.name}`} onClick={() => onSelectAccount?.(account.id)}>{children}</button>}
            onAction={action => onAccountAction ? onAccountAction(account.id, action) : onSelectAccount?.(account.id)}
          />)}</div>
        </div>
      )}
      {route === "buckets" && (
        <div>
          <section className="budget-assignment-strip" aria-label="Para asignar">
            <div className="budget-assignment-heading"><strong>Para asignar</strong><EnvelopeCurrencyToggle fxRate={current.data.fxRateUsdArs} /></div>
            {current.data.assignment?.status === "estimated" ? <EnvelopeDisplayAmount className="budget-assignment-amount" amount={current.data.assignment.toAssignArs} currency="ARS" estimated fxRate={current.data.fxRateUsdArs} /> : <span className="text-sm text-muted-foreground">No disponible en pesos</span>}
          </section>
          {envelopeGroups(buckets, current.data.assignment).map(({label,rows}) => <section key={label ?? "sobres"} aria-label={label ?? undefined}>
          {label && <h3 className="budget-group-label">{label}</h3>}
          {rows.map((b) => {
            const balance = bucketBudgetBalance(b, current.data.assignment);
            const Icon = envelopeIcon(b.name, Boolean(b.goalTarget));
            return (
            <button
              type="button"
              key={b.id}
              aria-label={`Abrir bucket ${b.name}`}
              className="budget-row w-full text-left"
              onClick={() => onSelectBucket?.(b.id)}
            >
              <span className="budget-row-icon"><Icon size={18} aria-hidden="true" /></span><span className="budget-row-name"><strong>{b.name}</strong></span>
              <EnvelopeDisplayAmount className="budget-row-amount" amount={balance.amount} currency={balance.currency} estimated={balance.estimated}
                fxRate={current.data.fxRateUsdArs} nativeOnly={b.isPaymentBucket} primaryClassName={Number(balance.amount) < 0 ? "text-destructive" : ""} />
            </button>
          ); })}</section>)}
        </div>
      )}
      <p role="status" className={route === "summary" ? "daily-freshness" : undefined}>
        {current.cached ? "Último resumen guardado" : "Resumen actualizado"} ·{" "}
        {new Date(current.capturedAt).toLocaleString("es-AR")}
      </p>
    </section>
  );
}
