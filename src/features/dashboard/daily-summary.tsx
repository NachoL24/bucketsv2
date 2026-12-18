"use client";

import React, { type ReactNode } from "react";
import { AlertCircle, ArrowDownLeft, ArrowRight, ArrowUpRight, ChevronRight, ShoppingBag } from "lucide-react";
import { FeatureLink } from "@/features/shared/link";
import { formatCurrency } from "@/lib/format";
import type { DashboardData } from "./content";
import type { DashboardPreferences } from "./preferences";

/** Presentation only. Amounts and accounting projections remain authoritative. */
export function nominalAmount(value: string | number, currency: string) {
  return `${currency} ${formatCurrency(value, currency).replace(/^(US\$|\$) /, "").replace(/,00$/, "")}`;
}

export function DailySummary({ data, preferences, upcoming, integrity, details, wealth, wealthPage, settingsAction }: {
  data: DashboardData;
  preferences: DashboardPreferences;
  upcoming?: ReactNode;
  integrity: ReactNode;
  details: ReactNode;
  wealth: ReactNode;
  wealthPage: boolean;
  settingsAction?: ReactNode;
}) {
  const active = data.buckets.filter((bucket) => !bucket.isPaymentBucket);
  const ars = active.filter((bucket) => bucket.currency === "ARS").slice(0, 4);
  const foreign = active.filter((bucket) => bucket.currency !== "ARS");
  const assignment = data.assignment;
  const activity = data.summary?.recentMovements ?? [];
  const issueCount = (data.summary?.reconciliationIssues ?? data.reconciliation.filter((row) => !row.isReconciled)).length + (data.summary?.overspentBucketIds.length ?? active.filter((bucket) => Number(bucket.available) < 0).length);
  const period = new Date().toLocaleDateString("es-AR", { month: "long", year: "numeric" });
  const visible = (id: DashboardPreferences["order"][number]) => !preferences.hidden.includes(id);
  const sheet = data.balanceSheet;
  return (
    <div className="daily-summary">
      <header className="daily-header">
        <div><p className="daily-period">{period.charAt(0).toUpperCase() + period.slice(1)}</p><h1>Inicio</h1><p className="daily-intro">Tu presupuesto y lo que viene.</p></div>
        {settingsAction}
      </header>
      {visible("money") && <section className="daily-assignment" aria-label="Para asignar">
        <div className="daily-section-head"><h2>Para asignar</h2><span>En pesos</span></div>
        {assignment?.status === "estimated" ? <>
          <div className="daily-currencies"><div><strong>{nominalAmount(assignment.toAssignArs, "ARS")}</strong></div></div>
          <p>Libre después de descontar lo reservado, los compromisos y lo asignado a tus sobres.</p>
          {Number(assignment.shortfallBeforeSpendingArs) > 0 && <p className="text-warning">
            Faltan {nominalAmount(assignment.shortfallBeforeSpendingArs!, "ARS")} para cubrir compromisos antes de fondear sobres.
          </p>}
          {Number(assignment.missingCoverageArs) > 0 && <p className="text-warning">
            Faltan {nominalAmount(assignment.missingCoverageArs!, "ARS")} para respaldar lo asignado a sobres.
          </p>}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer">Cómo se calcula</summary>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
              {([
                ["Ahorro protegido", assignment.deductions.protectedArs],
                ["Deuda de tarjeta registrada", assignment.deductions.postedCardDebtArs],
                ["Cobertura confirmada de tarjeta", assignment.deductions.confirmedCardCoverageArs],
                ["Cuotas futuras", assignment.deductions.plannedInstallmentsArs],
                ["Reserva adicional de tarjeta", assignment.deductions.extraCardReserveArs],
                ["Deudas netas con personas", assignment.deductions.contactPayablesArs],
                ["Disponible para sobres, antes de asignar", assignment.totalSpendableArs],
              ] as const).filter(([, amount]) => amount !== null && Number(amount) !== 0).map(([label, amount]) =>
                <React.Fragment key={label}><dt>{label}</dt><dd className="text-right tabular-nums">{nominalAmount(amount!, "ARS")}</dd></React.Fragment>)}
            </dl>
            <p>Usa las protecciones del cierre confirmado de {assignment.closeMonth} y tu cotización de referencia si hay saldo en dólares. Los recuperos pendientes no son efectivo.</p>
          </details>
          <FeatureLink href="/buckets" className="daily-assignment-action">Organizar dinero <ArrowRight aria-hidden="true" /></FeatureLink>
        </> : <p>{assignment?.status === "missing_reference"
          ? "Cargá una cotización de referencia para calcular el total en pesos."
          : assignment?.status === "protection_unavailable"
            ? "No pudimos validar las cuentas y los sobres protegidos del último cierre."
            : assignment?.status === "no_confirmed_protection"
              ? "Todavía no hay un cierre confirmado con el que identificar el dinero protegido."
              : "Este resumen todavía no incluye el cálculo en pesos. Actualizalo para verlo."}</p>}
          </section>}
      {sheet && <section className="daily-position" aria-label="Cuentas y patrimonio">
        <div>
          <h2>Dinero en cuentas</h2>
          <strong>{sheet.accountsArs === null ? "Sin equivalente en pesos" : nominalAmount(sheet.accountsArs, "ARS")}</strong>
          <p>Incluye ahorro e inversiones registradas. No es plata libre.</p>
          <p>{sheet.accountsByCurrency.map(({currency, amount}) => nominalAmount(amount, currency)).join(" · ")}</p>
          <FeatureLink href="/cuentas">Ver cuentas <ArrowRight aria-hidden="true" /></FeatureLink>
        </div>
        <div>
          <h2>Patrimonio neto</h2>
          <strong>{sheet.totalArs === null ? "Sin equivalente en pesos" : nominalAmount(sheet.totalArs, "ARS")}</strong>
          <p>Cuentas, bienes y plata a cobrar, menos deudas y cuotas pendientes.</p>
          {sheet.totalUsd !== null && <p>{nominalAmount(sheet.totalUsd, "USD")} equivalentes</p>}
          {wealthPage && <FeatureLink href="/patrimonio">Ver patrimonio <ArrowRight aria-hidden="true" /></FeatureLink>}
          <details><summary>Ver desglose</summary>
            {sheet.rows.map(row => <dl className="daily-position-breakdown" key={row.currency}>
              <dt>Financiero neto</dt><dd>{nominalAmount(row.financialNet, row.currency)}</dd>
              <dt>Bienes menos su deuda</dt><dd>{nominalAmount(row.goodsNet, row.currency)}</dd>
              <dt>Total</dt><dd>{nominalAmount(row.net, row.currency)}</dd>
            </dl>)}
            {sheet.totalArs === null && <p>Cargá una cotización de referencia para calcular el equivalente.</p>}
          </details>
        </div>
      </section>}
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
          <div className="daily-upcoming">{upcoming}</div>
          <section className="daily-wealth" aria-label="Panorama patrimonial"><details><summary><span><span className="daily-muted">Tu panorama completo</span><strong>{sheet ? "Balance financiero y cotización" : "Balance financiero"}</strong><span className="daily-muted">Ver saldos y referencia</span></span><ChevronRight aria-hidden="true" /></summary><div className="daily-wealth-detail">{wealth}</div></details></section>
        </aside>
      </div>
      <details className="daily-more"><summary>Más detalles de tus finanzas <ChevronRight aria-hidden="true" /></summary><div className="daily-more-content">{details}</div></details>
    </div>
  );
}
