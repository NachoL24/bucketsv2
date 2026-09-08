"use client";

import Link from "next/link";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CreditCard, Landmark, PiggyBank, WalletCards } from "lucide-react";

import { NotificationsShortcut } from "@/components/notifications-shortcut";
import { api } from "@/trpc/react";
import { sum } from "@/lib/money";
import { formatCurrency, ACCOUNT_TYPE_LABELS, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { useDashboardOverviewCacheBootstrap, useDashboardOverviewSnapshot } from "@/lib/offline/dashboard-overview-adapter";
import { isCapacitorAndroidClient } from "@/lib/offline/submit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const CURRENCIES = ["ARS", "USD"] as const;

function SignedAmount({ value, currency, positive = false }: { value: string; currency: string; positive?: boolean }) {
  return (
    <span className={positive ? "text-emerald-600 dark:text-emerald-400" : "tabular-nums"}>
      {positive ? "+" : ""}{formatCurrency(value, currency)}
    </span>
  );
}

function BucketDistributionChart({ buckets }: { buckets: Array<{ id: string; name: string; available: string; currency: string }> }) {
  const visible = buckets.filter((b) => Number(b.available) > 0).slice(0, 6);
  const max = Math.max(...visible.map((b) => Number(b.available)), 1);
  if (visible.length === 0) return null;
  return (
    <Card className="glass-panel">
      <CardHeader><CardTitle className="text-base">Distribución de fondos</CardTitle><p className="text-xs text-muted-foreground">Dónde está asignado tu dinero disponible</p></CardHeader>
      <CardContent className="space-y-4">
        {visible.map((bucket, index) => <div key={bucket.id} className="space-y-1.5"><div className="flex justify-between gap-3 text-xs"><span className="truncate text-muted-foreground">{bucket.name}</span><span className="font-medium tabular-nums">{formatCurrency(bucket.available, bucket.currency)}</span></div><div className="h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-gradient-to-r from-primary to-fuchsia-400" style={{ width: `${Math.max(6, Number(bucket.available) / max * 100)}%`, opacity: 1 - index * 0.08 }} /></div></div>)}
      </CardContent>
    </Card>
  );
}

// Aggregates aRecuperar by currency from the movement list (already queried in the
// dashboard). Returns entries only when at least one shared-expense exists.
function aRecuperarByCurrency(
  movements: Array<{ aRecuperar: string | null; currencyFrom: string | null; currencyTo: string | null }>,
): Array<{ currency: string; total: string }> {
  const acc: Record<string, string> = {};
  for (const m of movements) {
    if (!m.aRecuperar) continue;
    const currency = m.currencyFrom ?? m.currencyTo;
    if (!currency) continue;
    acc[currency] = sum([acc[currency] ?? "0", m.aRecuperar]).toString();
  }
  return Object.entries(acc)
    .filter(([, total]) => !sum([total]).isZero())
    .map(([currency, total]) => ({ currency, total }));
}

interface TrustSummaryProps {
  reconciliationIssues: Array<{ currency: string; unexplainedDifference: string }>;
  overspentCount: number;
  aRecuperar: Array<{ currency: string; total: string }>;
}

function TrustSummary({ reconciliationIssues, overspentCount, aRecuperar }: TrustSummaryProps) {
  const hasIssues = reconciliationIssues.length > 0 || overspentCount > 0 || aRecuperar.length > 0;
  if (!hasIssues) return null;

  return (
    <Card className="glass-panel border border-amber-500/20 bg-amber-500/5">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
          <AlertTriangle className="size-4" />
          Requiere atención
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {reconciliationIssues.map((row) => (
          <div key={row.currency} className="flex items-start justify-between gap-3 rounded-lg bg-background/60 px-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium">Diferencia de reconciliación · {row.currency}</p>
              <p className="text-xs text-muted-foreground">Saldo real y buckets no cuadran</p>
            </div>
            <span className="shrink-0 font-semibold tabular-nums text-destructive">
              {formatCurrency(row.unexplainedDifference, row.currency)}
            </span>
          </div>
        ))}

        {overspentCount > 0 && (
          <Link
            href="/buckets"
            className="flex items-start justify-between gap-3 rounded-lg bg-background/60 px-3 py-2 text-sm transition hover:bg-background"
          >
            <div className="min-w-0">
              <p className="font-medium">Buckets sobregirados</p>
              <p className="text-xs text-muted-foreground">Necesitan cobertura para cerrar</p>
            </div>
            <span className="shrink-0 font-semibold text-destructive">{overspentCount}</span>
          </Link>
        )}

        {aRecuperar.map((row) => (
          <Link
            key={row.currency}
            href="/movimientos"
            className="flex items-start justify-between gap-3 rounded-lg bg-background/60 px-3 py-2 text-sm transition hover:bg-background"
          >
            <div className="min-w-0">
              <p className="font-medium">A recuperar · {row.currency}</p>
              <p className="text-xs text-muted-foreground">Gastos compartidos pendientes de cobro</p>
            </div>
            <span className="shrink-0 font-semibold tabular-nums text-primary">
              {formatCurrency(row.total, row.currency)}
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

export function DashboardOverview({ greeting, userId }: { greeting: string; userId: string }) {
  const isAndroid = isCapacitorAndroidClient();
  const cacheBootstrap = useDashboardOverviewCacheBootstrap(isAndroid, userId);
  const overview = api.overview.get.useQuery(undefined, { enabled: cacheBootstrap.queryEnabled });
  const dashboardOverview = useDashboardOverviewSnapshot(overview, isAndroid, userId, cacheBootstrap.snapshot, cacheBootstrap.settled);
  const movements = api.movement.list.useQuery();

  if (dashboardOverview.isLoading) {
    return <div className="grid gap-4 sm:grid-cols-2"><div className="h-32 animate-pulse rounded-xl bg-muted" /><div className="h-32 animate-pulse rounded-xl bg-muted" /></div>;
  }
  if (dashboardOverview.error || !dashboardOverview.data) {
    return <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">No pudimos cargar tu resumen. Reintentá en unos segundos.</div>;
  }

  const { accounts, buckets, toAssign, reconciliation = [], netWorth } = dashboardOverview.data;
  const realAccounts = accounts.filter((a) => a.type !== "credit_card");
  const cards = accounts.filter((a) => a.type === "credit_card");
  const overspent = buckets.filter((b) => Number(b.available) < 0);
  const activeBuckets = buckets.filter((b) => !b.isPaymentBucket);

  const totals = CURRENCIES.map((currency) => {
    const real = realAccounts.filter((a) => a.currency === currency);
    const debt = cards.filter((a) => a.currency === currency);
    return {
      currency,
      hasAny: real.length > 0 || debt.length > 0,
      real: sum(real.map((a) => a.balance)).toString(),
      debt: sum(debt.map((a) => a.balance)).toString(),
      toAssign: toAssign.find((x) => x.currency === currency)?.amount ?? "0",
      reconciliation: reconciliation.find((x) => x.currency === currency),
    };
  }).filter((x) => x.hasAny);

  return (
    <div className="space-y-8 motion-safe:animate-[zaos-fade-up_450ms_ease-out_both]">
      <header className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-primary">Resumen financiero</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{greeting ? `Hola, ${greeting}` : "Tu dinero, claro"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">Todo lo importante de tus cuentas y buckets en un solo lugar.</p>
          {dashboardOverview.capturedAt && (
            <p className="mt-2 text-xs text-muted-foreground">
              {dashboardOverview.source === "snapshot" ? "Sin conexión · snapshot offline" : "Datos actuales del servidor"} · {new Date(dashboardOverview.capturedAt).toLocaleString("es-AR")}
            </p>
          )}
        </div>
        <div className="absolute right-0 top-0 flex items-center justify-end sm:static">
          <NotificationsShortcut />
        </div>
      </header>

      {accounts.length === 0 && <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Arrancá creando una cuenta y algunos buckets.</div>}

      <section className="grid gap-4 md:grid-cols-2" aria-label="Dinero por moneda">
        {totals.map((t) => {
          const negative = Number(t.toAssign) < 0;
          return (
            <Card key={t.currency} className="glass-panel overflow-hidden border-0 bg-gradient-to-br from-card to-muted/40 shadow-sm">
              <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
                <div><CardTitle className="text-sm font-medium text-muted-foreground">Dinero real · {t.currency}</CardTitle><p className="mt-1 text-3xl font-semibold tracking-tight">{formatCurrency(t.real, t.currency)}</p></div>
                <div className="rounded-xl bg-primary/10 p-2.5 text-primary"><WalletCards className="size-5" /></div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 border-t pt-4 min-[420px]:grid-cols-2">
                <div><p className="text-xs text-muted-foreground">Para asignar</p><p className={`mt-1 text-lg font-semibold ${negative ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`}>{formatCurrency(t.toAssign, t.currency)}</p></div>
                <div><p className="text-xs text-muted-foreground">Deuda de tarjetas</p><p className="mt-1 text-lg font-semibold">{formatCurrency(t.debt, t.currency)}</p></div>
              </CardContent>
            </Card>
          );
        })}
      </section>

      <section aria-label="Patrimonio neto">
        <Card className="glass-panel border-primary/20 bg-gradient-to-br from-primary/10 via-card to-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Patrimonio neto</CardTitle>
            <p className="text-xs text-muted-foreground">Activos menos deuda de tarjetas</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-background/50 p-4">
                <p className="text-xs text-muted-foreground">Equivalente en ARS</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                  {netWorth.netWorthArs === null ? "—" : formatCurrency(netWorth.netWorthArs, "ARS")}
                </p>
              </div>
              <div className="rounded-xl bg-background/50 p-4">
                <p className="text-xs text-muted-foreground">Equivalente en USD</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                  {netWorth.netWorthUsd === null ? "—" : formatCurrency(netWorth.netWorthUsd, "USD")}
                </p>
              </div>
            </div>
            <div className="grid gap-x-4 gap-y-2 border-t pt-3 text-xs text-muted-foreground sm:grid-cols-2">
              {netWorth.assetsByCurrency.map((row) => (
                <div key={`asset-${row.currency}`} className="flex justify-between gap-3">
                  <span>Activos · {row.currency}</span>
                  <span className="tabular-nums text-foreground">{formatCurrency(row.amount, row.currency)}</span>
                </div>
              ))}
              {netWorth.cardDebtByCurrency.map((row) => (
                <div key={`debt-${row.currency}`} className="flex justify-between gap-3">
                  <span>Deuda tarjetas · {row.currency}</span>
                  <span className="tabular-nums text-foreground">{formatCurrency(row.amount, row.currency)}</span>
                </div>
              ))}
            </div>
            {netWorth.netWorthArs === null && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Configurá una tasa USD/ARS para ver las equivalencias convertidas.
              </p>
            )}
            {netWorth.netWorthArs !== null && (
              <p className="text-xs text-muted-foreground">
                Tasa usada: {formatCurrency(dashboardOverview.data.fxRateUsdArs ?? "0", "ARS")} por USD
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <TrustSummary
        reconciliationIssues={reconciliation.filter((row) => !row.isReconciled)}
        overspentCount={overspent.length}
        aRecuperar={aRecuperarByCurrency(movements.data ?? [])}
      />

      {overspent.length > 0 && (
        <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-4" aria-label="Buckets sobregirados">
          <div className="flex items-center gap-2"><span className="size-2 rounded-full bg-destructive" /><h2 className="font-semibold text-destructive">Hay buckets que necesitan cobertura</h2></div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {overspent.map((b) => <Link key={b.id} href={`/buckets/${b.id}`} className="flex items-center justify-between rounded-lg bg-background/70 px-3 py-2 text-sm transition hover:bg-background"><span>{b.name}</span><span className="font-semibold text-destructive">Faltan {formatCurrency(Math.abs(Number(b.available)).toString(), b.currency)}</span></Link>)}
          </div>
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_1.35fr]">
        <BucketDistributionChart buckets={activeBuckets} />
        <Card className="glass-panel"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><PiggyBank className="size-4 text-primary" /> Salud de tus buckets</CardTitle></CardHeader><CardContent className="space-y-3">
          {activeBuckets.length === 0 && <p className="text-sm text-muted-foreground">Todavía no tenés buckets.</p>}
          {activeBuckets.slice(0, 8).map((b) => {
            const target = b.monthlyTarget ?? b.goalTarget;
            const percent = target && Number(target) > 0 ? Math.min(100, Math.max(0, Number(b.available) / Number(target) * 100)) : null;
            const negative = Number(b.available) < 0;
            return <Link key={b.id} href={`/buckets/${b.id}`} className="block rounded-lg p-2 transition hover:bg-muted/60"><div className="flex items-center justify-between gap-3 text-sm"><span className="truncate font-medium">{b.name}</span><span className={`shrink-0 font-semibold ${negative ? "text-destructive" : "tabular-nums"}`}>{formatCurrency(b.available, b.currency)}</span></div>{percent !== null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${negative ? "bg-destructive" : "bg-primary"}`} style={{ width: `${percent}%` }} /></div>}</Link>;
          })}
          {activeBuckets.length > 8 && <Link href="/buckets" className="block pt-1 text-sm font-medium text-primary hover:underline">Ver todos los buckets →</Link>}
        </CardContent></Card>

        <Card className="glass-panel"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><CreditCard className="size-4 text-primary" /> Tarjetas</CardTitle></CardHeader><CardContent className="space-y-3">
          {cards.length === 0 && <p className="text-sm text-muted-foreground">No hay tarjetas cargadas.</p>}
          {cards.map((card) => { const payment = buckets.find((b) => b.id === card.paymentBucketId); return <Link key={card.id} href={`/accounts/${card.id}`} className="flex items-center justify-between rounded-lg border p-3 transition hover:bg-muted/50"><div><p className="font-medium">{card.name}</p><p className="text-xs text-muted-foreground">{payment ? `Reserva: ${formatCurrency(payment.available, payment.currency)}` : "Sin bucket de pago"}</p></div><p className="font-semibold tabular-nums">{formatCurrency(card.balance, card.currency)}</p></Link>; })}
        </CardContent></Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        <Card className="glass-panel"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ArrowDownLeft className="size-4 text-primary" /> Actividad reciente</CardTitle></CardHeader><CardContent className="space-y-1">
          {movements.isLoading && <p className="text-sm text-muted-foreground">Cargando movimientos...</p>}
          {!movements.isLoading && (movements.data ?? []).slice(0, 6).map((m) => { const incoming = m.type === "income"; const currency = m.currencyTo ?? m.currencyFrom ?? "ARS"; const amount = m.amountTo ?? m.amountFrom ?? "0"; return <div key={m.id} className="flex items-center gap-3 rounded-lg px-2 py-2.5"><div className={`rounded-full p-2 ${incoming ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}>{incoming ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{m.description || MOVEMENT_TYPE_LABELS[m.type] || "Movimiento"}</p><p className="text-xs text-muted-foreground">{new Date(m.occurredAt).toLocaleDateString("es-AR")} · {MOVEMENT_TYPE_LABELS[m.type] || m.type}</p></div><SignedAmount value={amount} currency={currency} positive={incoming} /></div>; })}
          {!movements.isLoading && (movements.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay movimientos.</p>}
        </CardContent></Card>

        <Card className="glass-panel"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Landmark className="size-4 text-primary" /> Reconciliación</CardTitle></CardHeader><CardContent className="space-y-4">
          {totals.map((t) => { const row = t.reconciliation; return <div key={t.currency} className="space-y-2"><div className="flex items-center justify-between"><span className="text-sm font-medium">{t.currency}</span><span className={row?.isReconciled ? "text-xs font-medium text-emerald-600 dark:text-emerald-400" : "text-xs font-medium text-destructive"}>{row?.isReconciled ? "✓ Todo cierra" : "⚠ Revisar"}</span></div><div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>Saldo real</span><span className="text-right tabular-nums">{formatCurrency(row?.realBalance ?? t.real, t.currency)}</span><span>Asignado</span><span className="text-right tabular-nums">{formatCurrency(row?.allocations ?? "0", t.currency)}</span><span>Para asignar</span><span className="text-right font-medium text-foreground tabular-nums">{formatCurrency(row?.toAssign ?? t.toAssign, t.currency)}</span><span>Diferencia</span><span className={`text-right font-medium tabular-nums ${row?.isReconciled ? "text-emerald-600" : "text-destructive"}`}>{formatCurrency(row?.unexplainedDifference ?? "0", t.currency)}</span></div></div>; })}
        </CardContent></Card>
      </div>

      <section><div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold">Cuentas</h2><Link href="/cuentas" className="text-sm font-medium text-primary hover:underline">Ver todas →</Link></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{accounts.slice(0, 6).map((a) => <Link key={a.id} href={`/accounts/${a.id}`} className="flex items-center justify-between rounded-xl border bg-card p-4 transition hover:-translate-y-0.5 hover:shadow-sm"><div><p className="font-medium">{a.name}</p><p className="text-xs text-muted-foreground">{ACCOUNT_TYPE_LABELS[a.type]}</p></div><span className="font-semibold tabular-nums">{formatCurrency(a.balance, a.currency)}</span></Link>)}</div></section>
    </div>
  );
}
