"use client";
import { MonthlyCashFlowChart } from "./chart";
import React, { useState } from "react";
import { type FeatureClient, webFeatures } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
import { formatCurrency } from "@/lib/format";
import { historyQuery } from "@/features/movements/filters";
export function ReportsPage({
  client = webFeatures,
}: {
  client?: FeatureClient;
}) {
  const [period, setPeriod] = useState(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 5, 1, 12);
    return {
      start: start.toLocaleDateString("en-CA"),
      end: now.toLocaleDateString("en-CA"),
      fxRateUsdArs: undefined as string | undefined,
    };
  });
  const query = useFeatureQuery(client, "reports", period);
  const link = (
    currency: string,
    bucketId?: string,
    month?: string,
    financialFlow?: "income" | "expense",
    uncategorized?: boolean,
  ) => {
    const last = month ? new Date(`${month}-01T12:00:00Z`) : null;
    if (last) {
      last.setUTCMonth(last.getUTCMonth() + 1);
      last.setUTCDate(0);
    }
    return `/historial?${historyQuery({ currency: currency as "ARS" | "USD", bucketId, financialFlow, uncategorized, start: month ? [period.start, `${month}-01`].sort().at(-1) : period.start, end: last ? [period.end, last.toISOString().slice(0, 10)].sort()[0] : period.end })}`;
  };
  return (
    <section className="space-y-5" aria-label="Reportes financieros">
      <h1 className="text-2xl font-semibold">Reportes financieros</h1>
      <form
        className="flex flex-wrap gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setPeriod({
            start: String(f.get("start")),
            end: String(f.get("end")),
            fxRateUsdArs: f.get("fx") ? String(f.get("fx")) : undefined,
          });
        }}
      >
        <label>
          Desde
          <input
            className="rounded border p-2"
            name="start"
            type="date"
            required
            defaultValue={period.start}
          />
        </label>
        <label>
          Hasta
          <input
            className="rounded border p-2"
            name="end"
            type="date"
            required
            defaultValue={period.end}
          />
        </label>
        <label>
          Tasa fija ARS por USD (opcional)
          <input className="rounded border p-2" name="fx" inputMode="decimal" />
        </label>
        <button className="rounded border p-2">Ver reporte</button>
      </form>
      {query.loading && <p role="status">Calculando reportes…</p>}
      {query.error && <p role="alert">{query.error}</p>}
      {query.data && (
        <>
          <p className="text-sm text-muted-foreground">
            {query.data.methodology}
          </p>
          <h2 className="font-semibold">Ingresos y gastos propios</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {query.data.totals.map((t) => (
              <article key={t.currency} className="rounded border p-4">
                <h3>{t.currency}</h3>
                <p>Ingresos {formatCurrency(t.income, t.currency)}</p>
                <p>Gastos {formatCurrency(t.expenses, t.currency)}</p>
                <p>Neto {formatCurrency(t.net, t.currency)}</p>
                <a className="underline" href={link(t.currency)}>
                  Explorar movimientos del período
                </a>
              </article>
            ))}
          </div>
          {(["ARS", "USD"] as const).map((currency) => (
            <MonthlyCashFlowChart
              key={currency}
              currency={currency}
              points={query.data!.monthly.filter(
                (p) => p.currency === currency,
              )}
              href={(month, flow) => link(currency, undefined, month, flow)}
            />
          ))}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <caption>Ingresos, gastos y neto por mes y moneda</caption>
              <thead>
                <tr>
                  <th>Mes</th>
                  <th>Moneda</th>
                  <th>Ingresos</th>
                  <th>Gastos</th>
                  <th>Neto</th>
                </tr>
              </thead>
              <tbody>
                {query.data.monthly.map((r) => (
                  <tr key={`${r.month}-${r.currency}`}>
                    <td>
                      <a
                        className="underline"
                        href={link(r.currency, undefined, r.month)}
                      >
                        {r.month}
                      </a>
                    </td>
                    <td>{r.currency}</td>
                    <td>{formatCurrency(r.income, r.currency)}</td>
                    <td>{formatCurrency(r.expenses, r.currency)}</td>
                    <td>{formatCurrency(r.net, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2 className="font-semibold">Gasto por categoría</h2>
          {query.data.categories.length === 0 && (
            <p>Sin gastos en este período.</p>
          )}
          {query.data.categories.map((c) => (
            <p key={`${c.bucketId}-${c.currency}`}>
              <a
                className="underline"
                href={link(
                  c.currency,
                  c.bucketId ?? undefined,
                  undefined,
                  "expense",
                  c.bucketId === null,
                )}
              >
                {c.name} · {formatCurrency(c.amount, c.currency)}
              </a>
            </p>
          ))}
          <h2 className="font-semibold">Evolución patrimonial</h2>
          <p>
            {query.data.fxRateUsdArs
              ? `Conversión con tasa fija explícita: ${query.data.fxRateUsdArs} ARS/USD en todos los meses.`
              : "Patrimonio nominal por moneda. Ingresá una tasa explícita para ver equivalencias."}
          </p>
          {query.data.worth.map((w) => (
            <article key={w.month} className="rounded border p-3">
              <p>{w.month}</p>
              {w.byCurrency.map((r) => (
                <p key={r.currency}>
                  <a
                    className="underline"
                    href={link(r.currency, undefined, w.month)}
                  >
                    {formatCurrency(r.amount, r.currency)}
                  </a>
                </p>
              ))}
              {w.convertedArs !== null && (
                <p>
                  Equivalente {formatCurrency(w.convertedArs, "ARS")} ·{" "}
                  {formatCurrency(w.convertedUsd!, "USD")}
                </p>
              )}
            </article>
          ))}
          <h2 className="font-semibold">Tendencias por bucket</h2>
          {query.data.bucketTrends.map((t) => (
            <article
              key={`${t.bucketId}-${t.currency}`}
              className="rounded border p-4"
            >
              <h3>
                {t.name} · {t.currency}
              </h3>
              <p>
                {t.target
                  ? `Meta mensual actual: ${formatCurrency(t.target, t.currency)}`
                  : "Sin meta comparable en esta moneda"}
              </p>
              {t.points.map((p) => (
                <p key={p.month}>
                  <a
                    className="underline"
                    href={link(t.currency, t.bucketId, p.month, "expense")}
                  >
                    {p.month}
                  </a>
                  : {formatCurrency(p.actual, t.currency)} · promedio móvil{" "}
                  {formatCurrency(p.movingAverage, t.currency)}
                </p>
              ))}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
