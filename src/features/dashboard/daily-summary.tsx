"use client";

import React, { type ReactNode } from "react";
import { AlertCircle, ArrowDownLeft, ArrowRight, ArrowUpRight, ChevronRight, Plus, ShoppingBag } from "lucide-react";
import { FeatureLink } from "@/features/shared/link";
import { formatCurrency } from "@/lib/format";
import type { DashboardData } from "./content";
import type { DashboardPreferences } from "./preferences";

/** Presentation only. Amounts and accounting projections remain authoritative. */
export function nominalAmount(value: string | number, currency: string) {
  return `${currency} ${formatCurrency(value, currency).replace(/^(US\$|\$) /, "").replace(/,00$/, "")}`;
}

export function DailySummary({ data, preferences, upcoming, integrity, details, wealth, settingsAction }: {
  data: DashboardData;
  preferences: DashboardPreferences;
  upcoming?: ReactNode;
  integrity: ReactNode;
  details: ReactNode;
  wealth: ReactNode;
  settingsAction?: ReactNode;
}) {
  const active = data.buckets.filter((bucket) => !bucket.isPaymentBucket);
  const ars = active.filter((bucket) => bucket.currency === "ARS").slice(0, 4);
  const foreign = active.filter((bucket) => bucket.currency !== "ARS");
  const totals = data.summary?.totals ?? data.toAssign.map(row => ({ currency: row.currency, toAssign: row.amount }));
  const activity = data.summary?.recentMovements ?? [];
  const issueCount = (data.summary?.reconciliationIssues ?? data.reconciliation.filter((row) => !row.isReconciled)).length + (data.summary?.overspentBucketIds.length ?? active.filter((bucket) => Number(bucket.available) < 0).length);
  const period = new Date().toLocaleDateString("es-AR", { month: "long", year: "numeric" });
  const visible = (id: DashboardPreferences["order"][number]) => !preferences.hidden.includes(id);
  const equivalent = data.netWorth.netWorthArs;
  return (
    <div className="daily-summary">
      <header className="daily-header">
        <div><p className="daily-period">{period.charAt(0).toUpperCase() + period.slice(1)}</p><h1>Tu día, en orden.</h1><p className="daily-intro">Sabé qué tenés previsto. Registrá lo que pasa.</p></div>
        <div className="daily-header-actions"><FeatureLink href="/movimientos/nuevo" className="daily-register"><Plus aria-hidden="true" />Registrar movimiento</FeatureLink>{settingsAction}</div>
      </header>
      <details className={`daily-notice ${issueCount ? "has-issues" : ""}`}>
        <summary><AlertCircle aria-hidden="true" /><span><strong>{issueCount ? `${issueCount} ${issueCount === 1 ? "detalle necesita" : "detalles necesitan"} revisión.` : "Tus registros están en orden."}</strong><span> {issueCount ? "Revisá las diferencias y los sobres." : "Sin diferencias en las conciliaciones."}</span></span><span className="daily-notice-action">Revisar <ArrowRight aria-hidden="true" /></span></summary>
        <div className="daily-notice-detail">{integrity}</div>
      </details>
      <div className="daily-grid">
        <div className="daily-main-column">
          {visible("health") && <section className="daily-budget" aria-label="Tus sobres">
            <div className="daily-section-head"><div><h2>Tus sobres, a mano</h2><p>Disponible en cada sobre</p></div><FeatureLink href="/buckets">Ver sobres <ArrowRight aria-hidden="true" /></FeatureLink></div>
            <div className="daily-envelopes">{ars.map((bucket, index) => {
              const target = bucket.monthlyTarget ?? bucket.goalTarget;
              const percent = target && Number(target) > 0 ? Math.max(0, Math.min(100, Number(bucket.available) / Number(target) * 100)) : null;
              return <FeatureLink key={bucket.id} href={`/buckets/${bucket.id}`} className={`daily-envelope daily-tone-${index % 4}`}>
                <span className="daily-envelope-name"><i aria-hidden="true" /><strong>{bucket.name}</strong></span><span className="daily-envelope-description">{bucket.monthlyTarget ? "Presupuesto mensual" : bucket.goalTarget ? "Ahorro para tu meta" : "Dinero en este sobre"}</span><strong className={`daily-envelope-amount ${Number(bucket.available) < 0 ? "text-destructive" : ""}`}>{nominalAmount(bucket.available, bucket.currency)}</strong>
                {percent !== null ? <><span className="daily-meter" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span><span className="daily-envelope-target">{bucket.monthlyTarget ? "Meta mensual" : "Meta"}: {nominalAmount(target!, bucket.currency)}</span></> : <span className="daily-envelope-target">Sin meta definida</span>}<ChevronRight aria-hidden="true" />
              </FeatureLink>;
            })}</div>
            {active.length === 0 && <p className="daily-empty">Todavía no tenés sobres. <FeatureLink href="/buckets">Crear un bucket</FeatureLink></p>}
            {foreign.map((bucket) => <FeatureLink key={bucket.id} className="daily-foreign" href={`/buckets/${bucket.id}`}><span><ShoppingBag aria-hidden="true" />{bucket.name}<span className="daily-muted"> · ahorro en {bucket.currency}</span></span><strong>{nominalAmount(bucket.available, bucket.currency)}</strong></FeatureLink>)}
          </section>}
          {visible("activity") && <section className="daily-activity" aria-label="Actividad reciente">
            <div className="daily-section-head"><h2>Últimos movimientos</h2><FeatureLink href="/historial">Ver historial <ArrowRight aria-hidden="true" /></FeatureLink></div>
            {activity.map((movement) => {
              const incoming = movement.type === "income";
              const outgoing = movement.type === "expense";
              const currency = movement.currencyTo ?? movement.currencyFrom ?? "ARS";
              const value = movement.amountTo ?? movement.amountFrom ?? "0";
              return <div className="daily-movement" key={movement.id}><span className={`daily-movement-icon ${incoming ? "incoming" : ""}`}>{incoming ? <ArrowDownLeft aria-hidden="true" /> : <ArrowUpRight aria-hidden="true" />}</span><span className="daily-movement-name"><strong>{movement.description || "Movimiento"}</strong><span>{new Date(movement.occurredAt).toLocaleDateString("es-AR")} · {incoming ? "Ingreso" : "Movimiento"}</span></span><strong className={`daily-movement-amount ${incoming ? "incoming" : ""}`}>{incoming ? "+" : outgoing && Number(value) > 0 ? "−" : ""}{nominalAmount(value, currency)}</strong></div>;
            })}
            {activity.length === 0 && <p className="daily-empty">Todavía no hay movimientos.</p>}
          </section>}
        </div>
        <aside className="daily-side-column">
          {visible("money") && <section className="daily-assignment" aria-label="Para asignar">
            <div className="daily-section-head"><h2>Para asignar</h2><span>Sin distribuir</span></div><div className="daily-currencies">{totals.map((row) => <div key={row.currency}><span>{row.currency}</span><strong>{nominalAmount(row.toAssign, row.currency).replace(`${row.currency} `, "")}</strong></div>)}</div><p>Todavía no tienen un sobre.</p><FeatureLink href="/buckets" className="daily-assignment-action">Organizar dinero <ArrowRight aria-hidden="true" /></FeatureLink>
          </section>}
          <div className="daily-upcoming">{upcoming}</div>
          <section className="daily-wealth" aria-label="Panorama patrimonial"><details><summary><span><span className="daily-muted">Tu panorama completo</span><strong>Patrimonio <span>{equivalent === null ? "Sin equivalente disponible" : nominalAmount(equivalent, "ARS")}</span></strong><span className="daily-muted">Equivalente · ver desglose</span></span><ChevronRight aria-hidden="true" /></summary><div className="daily-wealth-detail">{wealth}</div></details></section>
        </aside>
      </div>
      <details className="daily-more"><summary>Más detalles de tus finanzas <ChevronRight aria-hidden="true" /></summary><div className="daily-more-content">{details}</div></details>
    </div>
  );
}
