"use client";
import React from "react";
import type { FeatureClient } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
import { FeatureLink } from "@/features/shared/link";
import { formatCurrency } from "@/lib/format";

/** Existing reminders only: dates and expected amounts are never inferred. */
export function UpcomingReminders({ client }: { client: FeatureClient }) {
  const query = useFeatureQuery(client, "recurrentRuleListReminders", { status: "pending" });
  const reminders = [...(query.data ?? [])].sort((a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime()).slice(0, 3);
  return (
    <section aria-label="Próximos compromisos" className="daily-upcoming-inner">
      <div className="daily-section-head"><h2 >Próximos pagos</h2><FeatureLink href="/recurrentes" className="daily-reminders-link">Ver todos</FeatureLink></div>
      {query.loading ? <p role="status" className="text-sm text-muted-foreground">Cargando recordatorios…</p> : query.error ? <div role="status" className="text-sm text-muted-foreground"><p>No se pudieron actualizar los recordatorios.</p><button className="min-h-11 text-primary underline" onClick={query.reload}>Reintentar</button></div> : reminders.length === 0 ? <p className="text-sm text-muted-foreground">No hay recordatorios pendientes.</p> : <ul className="daily-reminders">{reminders.map((reminder) => <li key={reminder.id} className="daily-reminder"><time className="daily-reminder-date" dateTime={new Date(reminder.scheduledFor).toISOString()}><strong>{new Date(reminder.scheduledFor).getDate()}</strong><span>{new Date(reminder.scheduledFor).toLocaleDateString("es-AR", { month: "short" })}</span></time><div><p className="text-sm font-medium">{reminder.description}</p><p className="text-xs text-muted-foreground">Importe previsto</p></div><span className="whitespace-nowrap text-sm font-semibold tabular-nums">{formatCurrency(reminder.amountExpected.toString(), reminder.currency)}</span></li>)}</ul>}
    </section>
  );
}
