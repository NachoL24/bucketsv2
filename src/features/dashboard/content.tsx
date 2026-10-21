"use client";
import { FeatureLink } from "@/features/shared/link";
import React, { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  Landmark,
  PiggyBank,
  WalletCards,
} from "lucide-react";
import {
  formatCurrency,
  ACCOUNT_TYPE_LABELS,
  MOVEMENT_TYPE_LABELS,
} from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { getOverview } from "@/server/services/overview";
import type { DashboardModule, DashboardPreferences } from "./preferences";
function SignedAmount({
  value,
  currency,
  positive = false,
}: {
  value: string;
  currency: string;
  positive?: boolean;
}) {
  return (
    <span
      className={
        positive ? "text-emerald-600 dark:text-emerald-400" : "tabular-nums"
      }
    >
      {positive ? "+" : ""}
      {formatCurrency(value, currency)}
    </span>
  );
}

function BucketDistributionChart({
  buckets,
}: {
  buckets: Array<{
    id: string;
    name: string;
    available: string;
    currency: string;
  }>;
}) {
  const visible = buckets.filter((b) => Number(b.available) > 0).slice(0, 6);
  if (visible.length === 0) return null;
  const byCurrency = new Map<string, typeof visible>();
  for (const bucket of visible) {
    const rows = byCurrency.get(bucket.currency) ?? [];
    rows.push(bucket);
    byCurrency.set(bucket.currency, rows);
  }
  return (
    <Card className="glass-panel" role="region" aria-label="Distribución de fondos">
      <CardHeader>
        <CardTitle className="text-base">Distribución de fondos</CardTitle>
        <p className="text-xs text-muted-foreground">
          Dónde está asignado tu dinero disponible
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {[...byCurrency].map(([currency, rows]) => {
          const max = Math.max(...rows.map((bucket) => Number(bucket.available)), 1);
          return (
            <div key={currency} role="group" aria-label={currency} className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{currency}</h3>
              {rows.map((bucket, index) => (
                <div key={bucket.id} className="space-y-1.5">
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="truncate text-muted-foreground">{bucket.name}</span>
                    <span className="font-medium tabular-nums">{formatCurrency(bucket.available, bucket.currency)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(6, (Number(bucket.available) / max) * 100)}%`, opacity: 1 - index * 0.08 }}
                    />
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

interface TrustSummaryProps {
  aRecuperar: Array<{ currency: string; total: string }>;
}

function RecoverySummary({ aRecuperar }: TrustSummaryProps) {
  if (aRecuperar.length === 0) return null;

  return (
    <Card className="glass-panel border border-amber-500/20 bg-amber-500/5">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
          <AlertTriangle className="size-4" />
          A recuperar
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {aRecuperar.map((row) => (
          <FeatureLink
            key={row.currency}
            href="/movimientos"
            className="flex items-start justify-between gap-3 rounded-lg bg-background/60 px-3 py-2 text-sm transition hover:bg-background"
          >
            <div className="min-w-0">
              <p className="font-medium">A recuperar · {row.currency}</p>
              <p className="text-xs text-muted-foreground">
                Gastos compartidos pendientes de cobro
              </p>
            </div>
            <span className="shrink-0 font-semibold tabular-nums text-primary">
              {formatCurrency(row.total, row.currency)}
            </span>
          </FeatureLink>
        ))}
      </CardContent>
    </Card>
  );
}

type Overview = Awaited<ReturnType<typeof getOverview>>;
type Total = Overview["summary"]["totals"][number];
type DashboardData = Omit<Overview, "summary"> & {
  summary?: Omit<Overview["summary"], "totals"> & {
    totals: (Omit<Total, "reconciliation"> & {
      reconciliation?: Total["reconciliation"];
    })[];
  };
};

function amountForCurrency(
  rows: Array<{ currency: string; amount: string }>,
  currency: string,
) {
  return rows.find((row) => row.currency === currency)?.amount ?? "0";
}

function WealthBreakdown({ data }: { data: DashboardData }) {
  const { netWorth } = data;
  return (
    <Card className="glass-panel" role="region" aria-label="Desglose patrimonial">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Desglose patrimonial</CardTitle>
        <p className="text-xs text-muted-foreground">
          Los buckets organizan dinero disponible y no se suman como activos.
        </p>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        {netWorth.netWorthByCurrency.map(({ currency, amount }) => {
          const lines = [
            ["Activos en cuentas", amountForCurrency(netWorth.assetsByCurrency, currency)],
            ["A recuperar de contactos", amountForCurrency(netWorth.contactCreditByCurrency, currency)],
            ["Recuperos no migrados", amountForCurrency(netWorth.legacyRecoveryByCurrency, currency)],
            ["A pagar a contactos", amountForCurrency(netWorth.contactDebtByCurrency, currency)],
            ["Deuda de tarjetas", amountForCurrency(netWorth.cardDebtByCurrency, currency)],
          ] as const;

          return (
            <section key={currency} aria-label={`Desglose ${currency}`} className="rounded-xl border bg-background/40 p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {currency} nominal
              </h3>
              <dl className="space-y-2 text-sm">
                {lines.map(([label, value], index) => (
                  <div key={label} className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="shrink-0 tabular-nums">
                      {index >= 3 ? "−" : "+"}{formatCurrency(value, currency)}
                    </dd>
                  </div>
                ))}
                <div className="flex items-start justify-between gap-3 border-t pt-2 font-semibold">
                  <dt>Patrimonio neto</dt>
                  <dd className="shrink-0 tabular-nums">{formatCurrency(amount, currency)}</dd>
                </div>
              </dl>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}

function WealthHero({
  data,
  onEditFxRate,
  onOpenFxEditor,
}: {
  data: DashboardData;
  onEditFxRate?: (rate: string) => Promise<void>;
  onOpenFxEditor: () => void;
}) {
  const { netWorth } = data;
  return (
    <section aria-label="Patrimonio total" role="region">
      <Card className="glass-panel overflow-hidden border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card">
        <CardHeader className="pb-3">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
            Patrimonio inclusivo
          </p>
          <CardTitle className="text-lg">Tu patrimonio total</CardTitle>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {data.accounts.length === 0
              ? "Agregá una cuenta para empezar a ver tu patrimonio."
              : "Activos y saldos a cobrar, menos deudas y saldos a pagar."}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {([
              ["ARS", netWorth.netWorthArs],
              ["USD", netWorth.netWorthUsd],
            ] as const).map(([currency, value]) => (
              <div key={currency} className="rounded-xl border border-border/70 bg-background/45 p-4">
                <p className="text-xs text-muted-foreground">Equivalente total en {currency}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
                  {value === null ? "—" : formatCurrency(value, currency)}
                </p>
                {value === null && (
                  <p className="mt-1 text-xs text-warning">
                    Requiere una cotización de referencia válida.
                  </p>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {netWorth.netWorthByCurrency.map((row) => (
                <p key={row.currency}>
                  <span className="text-muted-foreground">Nominal {row.currency} </span>
                  <span className="font-semibold tabular-nums">{formatCurrency(row.amount, row.currency)}</span>
                </p>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {data.fxRateUsdArs ? (
                <span>Cotización de referencia: {formatCurrency(data.fxRateUsdArs, "ARS")} por USD</span>
              ) : (
                <span>Cotización de referencia sin configurar</span>
              )}
              {onEditFxRate ? (
                <Button type="button" variant="outline" className="min-h-11" onClick={onOpenFxEditor}>
                  Editar cotización
                </Button>
              ) : (
                <FeatureLink href="/buckets" className="inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-primary underline-offset-4 hover:underline">
                  Configurar cotización en Buckets
                </FeatureLink>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

export function DashboardContent({
  data,
  preferences,
  onEditFxRate,
}: {
  data: DashboardData;
  preferences: DashboardPreferences;
  onEditFxRate?: (rate: string) => Promise<void>;
}) {
  const [fxEditorOpen, setFxEditorOpen] = useState(false);
  const [fxDraft, setFxDraft] = useState(data.fxRateUsdArs ?? "");
  const [fxError, setFxError] = useState("");
  const [fxSaving, setFxSaving] = useState(false);
  const saveFxRate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const rate = fxDraft.trim();
    if (!onEditFxRate || !rate) return;
    setFxSaving(true);
    setFxError("");
    try {
      await onEditFxRate(rate);
      setFxEditorOpen(false);
    } catch (error) {
      setFxError(error instanceof Error ? error.message : "No se pudo guardar la cotización.");
    } finally {
      setFxSaving(false);
    }
  };
  const { accounts, buckets, summary } = data;
  const cards = accounts.filter((a) => a.type === "credit_card");
  const overspent = buckets.filter((b) =>
    summary
      ? summary.overspentBucketIds.includes(b.id)
      : Number(b.available) < 0,
  );
  const activeBuckets = buckets.filter((b) => !b.isPaymentBucket);
  const totals = summary?.totals ?? [];
  const recentMovements = summary?.recentMovements ?? [];
  const modules: Record<DashboardModule, ReactNode> = {
    money: (
      <section
        className="grid gap-4 md:grid-cols-2"
        aria-label="Dinero por moneda"
      >
        {totals.map((t) => {
          const negative = Number(t.toAssign) < 0;
          return (
            <Card
              key={t.currency}
              className="glass-panel overflow-hidden border-0 bg-gradient-to-br from-card to-muted/40 shadow-sm"
            >
              <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
                <div>
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    Dinero real · {t.currency}
                  </CardTitle>
                  <p className="mt-1 whitespace-nowrap text-2xl font-semibold tracking-tight tabular-nums">
                    {formatCurrency(t.real, t.currency)}
                  </p>
                </div>
                <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
                  <WalletCards className="size-5" />
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 border-t pt-4">
                <div>
                  <p className="text-xs text-muted-foreground">Para asignar</p>
                  <p
                    className={`mt-1 whitespace-nowrap text-lg font-semibold tabular-nums ${negative ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`}
                  >
                    {formatCurrency(t.toAssign, t.currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    Deuda de tarjetas
                  </p>
                  <p className="mt-1 whitespace-nowrap text-lg font-semibold tabular-nums">
                    {formatCurrency(t.debt, t.currency)}
                  </p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </section>
    ),
    worth: <WealthBreakdown data={data} />,
    distribution: <BucketDistributionChart buckets={activeBuckets} />,
    health: (
      <Card className="glass-panel">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <PiggyBank className="size-4 text-primary" /> Salud de tus buckets
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {activeBuckets.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Todavía no tenés buckets.
            </p>
          )}
          {activeBuckets.slice(0, 8).map((b) => {
            const target = b.monthlyTarget ?? b.goalTarget;
            const percent =
              target && Number(target) > 0
                ? Math.min(
                    100,
                    Math.max(0, (Number(b.available) / Number(target)) * 100),
                  )
                : null;
            const negative = Number(b.available) < 0;
            return (
              <FeatureLink
                key={b.id}
                href={`/buckets/${b.id}`}
                className="block rounded-lg p-2 transition hover:bg-muted/60"
              >
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate font-medium">{b.name}</span>
                  <span
                    className={`shrink-0 font-semibold ${negative ? "text-destructive" : "tabular-nums"}`}
                  >
                    {formatCurrency(b.available, b.currency)}
                  </span>
                </div>
                {percent !== null && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full ${negative ? "bg-destructive" : "bg-primary"}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                )}
              </FeatureLink>
            );
          })}
          {activeBuckets.length > 8 && (
            <FeatureLink
              href="/buckets"
              className="block pt-1 text-sm font-medium text-primary hover:underline"
            >
              Ver todos los buckets →
            </FeatureLink>
          )}
        </CardContent>
      </Card>
    ),
    cards: (
      <Card className="glass-panel" role="region" aria-label="Tarjetas">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="size-4 text-primary" /> Tarjetas
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {cards.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No hay tarjetas cargadas.
            </p>
          )}
          {cards.map((card) => {
            const payment = buckets.find((b) => b.id === card.paymentBucketId);
            return (
              <FeatureLink
                key={card.id}
                href={`/accounts/${card.id}`}
                className="flex items-center justify-between rounded-lg border p-3 transition hover:bg-muted/50"
              >
                <div>
                  <p className="font-medium">{card.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {payment
                      ? `Disponible en reserva: ${formatCurrency(payment.available, payment.currency)}`
                      : "Sin reserva vinculada"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Deuda</p>
                  <p className="font-semibold tabular-nums">{formatCurrency(card.balance, card.currency)}</p>
                </div>
              </FeatureLink>
            );
          })}
        </CardContent>
      </Card>
    ),
    activity: (
      <Card className="glass-panel">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ArrowDownLeft className="size-4 text-primary" /> Actividad reciente
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {!summary && (
            <p className="text-sm text-muted-foreground">
              Sincronizá para actualizar la actividad y los indicadores.
            </p>
          )}
          {recentMovements.map((m) => {
            const incoming = m.type === "income";
            const currency = m.currencyTo ?? m.currencyFrom ?? "ARS";
            const amount = m.amountTo ?? m.amountFrom ?? "0";
            return (
              <div
                key={m.id}
                className="flex items-center gap-3 rounded-lg px-2 py-2.5"
              >
                <div
                  className={`rounded-full p-2 ${incoming ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}
                >
                  {incoming ? (
                    <ArrowDownLeft className="size-4" />
                  ) : (
                    <ArrowUpRight className="size-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.description ||
                      MOVEMENT_TYPE_LABELS[m.type] ||
                      "Movimiento"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")} ·{" "}
                    {MOVEMENT_TYPE_LABELS[m.type] || m.type}
                  </p>
                </div>
                <SignedAmount
                  value={amount}
                  currency={currency}
                  positive={incoming}
                />
              </div>
            );
          })}
          {summary && recentMovements.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Todavía no hay movimientos.
            </p>
          )}
          <FeatureLink
            href="/historial"
            className="block pt-2 text-sm font-medium text-primary hover:underline"
          >
            Ver historial completo →
          </FeatureLink>
        </CardContent>
      </Card>
    ),
    accounts: (
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Cuentas</h2>
          <FeatureLink
            href="/cuentas"
            className="text-sm font-medium text-primary hover:underline"
          >
            Ver todas →
          </FeatureLink>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.slice(0, 6).map((a) => (
            <FeatureLink
              key={a.id}
              href={`/accounts/${a.id}`}
              className="flex min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-4 transition hover:-translate-y-0.5 hover:shadow-sm"
            >
              <div className="w-full min-w-0">
                <p className="break-words font-medium">{a.name}</p>
                <p className="text-xs text-muted-foreground">
                  {ACCOUNT_TYPE_LABELS[a.type]}
                </p>
              </div>
              <span className="max-w-full whitespace-nowrap text-sm font-semibold tabular-nums">
                {formatCurrency(a.balance, a.currency)}
              </span>
            </FeatureLink>
          ))}
        </div>
      </section>
    ),
    recoveries: (
      <RecoverySummary aRecuperar={summary?.recoveryTotals ?? []} />
    ),
  };
  const reconciliationIssues =
    summary?.reconciliationIssues ??
    data.reconciliation.filter((row) => !row.isReconciled);
  const integrityCount = reconciliationIssues.length + overspent.length;
  return (
    <div className="space-y-4">
      <WealthHero
        data={data}
        onEditFxRate={onEditFxRate}
        onOpenFxEditor={() => {
          setFxDraft(data.fxRateUsdArs ?? "");
          setFxError("");
          setFxEditorOpen(true);
        }}
      />
      <section aria-label="Integridad financiera" role="region">
        <details className="rounded-xl border bg-card/70">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex min-w-0 items-center gap-2">
              <AlertTriangle aria-hidden="true" className={integrityCount ? "size-4 text-warning" : "size-4 text-positive"} />
              <span>
                <span className="block text-sm font-semibold">Integridad financiera</span>
                <span className="block text-xs text-muted-foreground">
                  {integrityCount
                    ? `${integrityCount} ${integrityCount === 1 ? "detalle para revisar" : "detalles para revisar"}`
                    : "Sin diferencias en las conciliaciones"}
                </span>
              </span>
            </span>
            <span className={integrityCount ? "shrink-0 text-xs font-medium text-warning" : "shrink-0 text-xs font-medium text-positive"}>
              {integrityCount ? "Revisar" : "Todo en orden"}
            </span>
          </summary>
          <div className="space-y-3 border-t px-4 py-3">
            {reconciliationIssues.map((row) => (
              <div key={`reconciliation-${row.currency}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-surface px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">Diferencia de reconciliación · {row.currency}</p>
                  <p className="text-xs text-muted-foreground">Saldo real y buckets no cuadran</p>
                </div>
                <div className="flex items-center gap-3">
                  <p className="font-semibold tabular-nums text-warning">{formatCurrency(row.unexplainedDifference, row.currency)}</p>
                  <FeatureLink href="/cuentas" className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-primary underline-offset-4 hover:underline">
                    Abrir cuentas
                  </FeatureLink>
                </div>
              </div>
            ))}
            {overspent.map((b) => (
              <FeatureLink key={b.id} href={`/buckets/${b.id}`} className="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-warning-surface px-3 py-2 text-sm transition hover:bg-warning-surface/80">
                <span className="min-w-0 truncate">{b.name} · {b.currency}</span>
                <span className="shrink-0 font-semibold text-warning">Faltan {formatCurrency(Math.abs(Number(b.available)).toString(), b.currency)}</span>
              </FeatureLink>
            ))}
            {integrityCount === 0 && (
              <p className="text-sm text-muted-foreground">Las conciliaciones y saldos de buckets no reportan diferencias.</p>
            )}
            <section aria-label="Reconciliación" role="region" className="space-y-2 border-t pt-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Landmark aria-hidden="true" className="size-4 text-primary" /> Reconciliación
              </h2>
              {data.reconciliation.map((row) => (
                <details key={row.currency} open={!row.isReconciled} className="rounded-lg border px-3 py-2">
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span>Reconciliación · {row.currency}</span>
                    <span className={row.isReconciled ? "text-xs font-medium text-positive" : "text-xs font-medium text-warning"}>
                      {row.isReconciled ? "✓ Todo cierra" : "⚠ Revisar"}
                    </span>
                  </summary>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Saldo real</span>
                    <span className="text-right tabular-nums">{formatCurrency(row.realBalance, row.currency)}</span>
                    <span>Asignado</span>
                    <span className="text-right tabular-nums">{formatCurrency(row.allocations, row.currency)}</span>
                    <span>Para asignar</span>
                    <span className="text-right font-medium text-foreground tabular-nums">{formatCurrency(row.toAssign, row.currency)}</span>
                    <span>Diferencia</span>
                    <span className={`text-right font-medium tabular-nums ${row.isReconciled ? "text-positive" : "text-warning"}`}>
                      {formatCurrency(row.unexplainedDifference, row.currency)}
                    </span>
                  </div>
                </details>
              ))}
            </section>
          </div>
        </details>
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {preferences.order
          .filter((id) => !preferences.hidden.includes(id))
          .map((id) => (
            <section key={id} data-dashboard-module={id}>
              {modules[id]}
            </section>
          ))}
      </div>
      <Dialog open={fxEditorOpen} onOpenChange={setFxEditorOpen}>
        <DialogContent>
          <form onSubmit={saveFxRate} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Editar cotización de referencia</DialogTitle>
              <DialogDescription>
                Ingresá cuántos pesos argentinos equivalen a un dólar. Esta tasa la definís vos; no es una cotización en vivo.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="dashboard-reference-rate">Cotización ARS por USD</Label>
              <Input
                id="dashboard-reference-rate"
                aria-label="Dólar de referencia"
                inputMode="decimal"
                value={fxDraft}
                onChange={(event) => setFxDraft(event.target.value)}
                required
                minLength={1}
              />
            </div>
            {fxError && <p role="alert" className="text-sm text-destructive">{fxError}</p>}
            <DialogFooter>
              <Button type="submit" className="min-h-11" disabled={fxSaving || !fxDraft.trim()}>
                {fxSaving ? "Guardando…" : "Guardar cotización"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
