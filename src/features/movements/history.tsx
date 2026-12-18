"use client";
import React, { useEffect, useState } from "react";
import {
  type FeatureClient,
  webFeatures,
  downloadCsv,
} from "@/features/shared/client";
import { filtersFromUrl, historyOriginFromUrl, historySearch, type HistoryFilters } from "./filters";
import { FeatureLink } from "@/features/shared/link";
import { SharedExpenseDetail, isSharedExpense } from "./shared-expense-detail";
import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { ReverseCardPayment } from "./card-payment";
import { FxRepairDialog } from "./fx-repair";
import { PaymentCorrectionDialog } from "./payment-correction";

type Result = Awaited<ReturnType<FeatureClient["history"]>>;
export function MovementHistory({
  client = webFeatures,
  initialSearch = "",
}: {
  client?: FeatureClient;
  initialSearch?: string;
}) {
  const [filters, setFilters] = useState<HistoryFilters>(() => filtersFromUrl(initialSearch));
  const [origin] = useState(() => historyOriginFromUrl(initialSearch));
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [repairId, setRepairId] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const change = (key: string, value: unknown) =>
    setFilters((old) => ({
      ...old,
      [key]: value === "" ? undefined : value,
      page: 0,
    }));
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${historySearch(filters, origin)}`);
      client
        .history(filters)
        .then((data) => {
          if (active) setResult(data);
        })
        .catch((err) => {
          if (active) setError(err.message);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, filters, origin]);
  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const data = await client.historyExport(filters);
      downloadCsv(data.csv);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo exportar.");
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="space-y-4" aria-label="Historial de movimientos">
      {paymentId && <PaymentCorrectionDialog movementId={paymentId} client={client} onClose={() => setPaymentId(null)} onSaved={() => setFilters(old => ({ ...old }))} />}
      {repairId && <FxRepairDialog exchangeId={repairId} client={client} onClose={() => setRepairId(null)} onSaved={() => setFilters(old => ({ ...old }))} />}
      <header>
        {origin && <FeatureLink href={`/${origin.kind === "account" ? "accounts" : "buckets"}/${origin.id}`}
          className="flex min-h-11 w-fit items-center text-sm text-primary">
          {origin.kind === "account" ? "Volver a la cuenta" : "Volver al sobre"}
        </FeatureLink>}
        <h1 className="text-2xl font-semibold">Buscar movimientos</h1>
        <p>Combiná filtros y exportá el resultado completo.</p>
      </header>
      <form
        onSubmit={(event) => event.preventDefault()}
        className="history-filters"
      >
        <div className="history-filter-grid">
        <label>
          Comercio, descripción, persona o importe
          <input
            className="w-full rounded border p-2"
            value={filters.q ?? ""}
            onChange={(e) => change("q", e.target.value)}
          />
        </label>
        <label>
          Cuenta o tarjeta
          <select
            className="w-full rounded border p-2"
            value={filters.accountId ?? ""}
            onChange={(e) => change("accountId", e.target.value)}
          >
            <option value="">Todas</option>
            {result?.accounts.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bucket
          <select
            className="w-full rounded border p-2"
            value={filters.bucketId ?? ""}
            onChange={(e) => change("bucketId", e.target.value)}
          >
            <option value="">Todos</option>
            {result?.buckets.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Moneda
          <select
            className="w-full rounded border p-2"
            value={filters.currency ?? ""}
            onChange={(e) => change("currency", e.target.value)}
          >
            <option value="">ARS y USD separados</option>
            <option>ARS</option>
            <option>USD</option>
          </select>
        </label>
        </div>
        <details className="history-advanced"><summary>Más filtros</summary><div className="history-filter-grid">
        <label>
          Flujo financiero
          <select
            className="w-full rounded border p-2"
            value={filters.financialFlow ?? ""}
            onChange={(e) => change("financialFlow", e.target.value)}
          >
            <option value="">Todos los movimientos</option>
            <option value="income">Ingresos del reporte</option>
            <option value="expense">Gastos propios del reporte</option>
          </select>
        </label>
        <label>
          Tipo
          <select
            className="w-full rounded border p-2"
            value={filters.type ?? ""}
            onChange={(e) => change("type", e.target.value)}
          >
            <option value="">Todos</option>
            {Object.entries(MOVEMENT_TYPE_LABELS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Desde
          <input
            className="w-full rounded border p-2"
            type="date"
            value={filters.start ?? ""}
            onChange={(e) => change("start", e.target.value)}
          />
        </label>
        <label>
          Hasta
          <input
            className="w-full rounded border p-2"
            type="date"
            value={filters.end ?? ""}
            onChange={(e) => change("end", e.target.value)}
          />
        </label>
        <label>
          Fuente
          <input
            className="w-full rounded border p-2"
            value={filters.source ?? ""}
            onChange={(e) => change("source", e.target.value)}
            placeholder="web, mcp…"
          />
        </label>
        {(
          [
            ["installments", "Cuotas"],
            ["shared", "Compartidos"],
            ["pendingRecovery", "A recuperar pendiente"],
            ["uncategorized", "Sin categorizar"],
          ] as const
        ).map(([key, text]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={Boolean(filters[key])}
              onChange={(e) => change(key, e.target.checked || undefined)}
            />{" "}
            {text}
          </label>
        ))}
        <button
          className="rounded border p-2"
          type="button"
          onClick={() => setFilters({})}
        >
          Limpiar filtros
        </button>
        </div></details>
      </form>
      {error && <p role="alert">{error}</p>}
      {loading ? (
        <p role="status">Buscando…</p>
      ) : (
        result && (
          <>
            <p>
              {result.count} movimientos · página {result.page + 1}
            </p>
            <div className="flex flex-wrap gap-4">
              {result.totals.map((total) => (
                <p key={total.currency}>
                  {total.currency}: salidas{" "}
                  {formatCurrency(total.outgoing, total.currency)} · entradas{" "}
                  {formatCurrency(total.incoming, total.currency)}
                </p>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Entradas y salidas de las cuentas seleccionadas, incluidas las transferencias. Para ver ingresos y gastos propios, abrí Reportes.
            </p>
            {result.rows.length === 0 && (
              <p>
                No encontramos movimientos. Probá ampliar el período o limpiar
                los filtros.
              </p>
            )}
            {result.rows.map((row) => (
              <article key={row.id} className="history-movement">
                {row.source === "card_payment" && row.type === "credit_payment" && <ReverseCardPayment movementId={row.id} client={client} onSaved={() => setFilters(old => ({ ...old }))} />}
                {row.type === "expense" && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => setPaymentId(row.id)}>Corregir pago a tarjeta</button>}
                {row.type === "exchange" && row.accountFrom && row.accountTo && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => setRepairId(row.id)}>Convertir asignaciones</button>}
                <p className="font-medium">
                  {row.description || MOVEMENT_TYPE_LABELS[row.type]} ·{" "}
                  {new Date(row.occurredAt).toLocaleDateString("es-AR")}
                </p>
                <p>
                  {(row.accountFrom ?? row.accountTo) && `${row.accountFrom ?? row.accountTo} · `}
                  {row.bucket ?? "Sin sobre"}
                  {!isSharedExpense(row) && row.sharedWith && ` · ${row.sharedWith}`}
                </p>
                {isSharedExpense(row) ? <SharedExpenseDetail row={row} /> : <>
                  <p>
                    {row.amountFrom && row.currencyFrom && formatCurrency(row.amountFrom, row.currencyFrom)}{" "}
                    {row.amountTo && row.currencyTo && `→ ${formatCurrency(row.amountTo, row.currencyTo)}`}
                  </p>
                  {row.ownAmount && row.ownCurrency &&
                    <p>Gasto propio: {formatCurrency(row.ownAmount, row.ownCurrency)}</p>}
                </>}
                <details className="history-reference"><summary>Referencia y clasificación</summary><small>
                  {row.ruleInfo && (
                    <span>
                      Regla: {row.ruleInfo.name} · {row.ruleInfo.reason} ·{" "}
                      <a
                        href={`/reglas?movementId=${row.id}`}
                        className="underline"
                      >
                        Corregir clasificación
                      </a>
                    </span>
                  )}
                  {row.source} · {row.id}
                </small></details>
              </article>
            ))}
            <div className="flex flex-wrap gap-3">
              <button
                className="rounded border p-2"
                disabled={result.page === 0}
                onClick={() =>
                  setFilters((old) => ({ ...old, page: result.page - 1 }))
                }
              >
                Anterior
              </button>
              <button
                className="rounded border p-2"
                disabled={(result.page + 1) * 50 >= result.count}
                onClick={() =>
                  setFilters((old) => ({ ...old, page: result.page + 1 }))
                }
              >
                Siguiente
              </button>
              <button
                className="rounded border p-2"
                disabled={exporting}
                onClick={() => void exportCsv()}
              >
                {exporting ? "Exportando…" : "Exportar CSV completo"}
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}
