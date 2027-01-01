"use client";
import React, { useEffect, useState } from "react";
import { ChevronDown, Search, SlidersHorizontal, ArrowDownLeft, ArrowUpRight, ArrowLeftRight, WalletCards } from "lucide-react";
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
type HistoryRow = Result["rows"][number];

function movementDate(row: HistoryRow) {
  // Match the existing displayed local calendar date; do not regroup using UTC.
  return new Date(row.occurredAt).toLocaleDateString("es-AR");
}

function amountParts(row: HistoryRow) {
  const from = row.amountFrom != null && row.currencyFrom ? formatCurrency(row.amountFrom, row.currencyFrom) : null;
  const to = row.amountTo != null && row.currencyTo ? formatCurrency(row.amountTo, row.currencyTo) : null;
  if (row.type === "contact_expense") {
    return row.ownAmount != null && row.ownCurrency
      ? { main: formatCurrency(row.ownAmount, row.ownCurrency), caption: "Tu parte" }
      : { main: "No registrada", caption: "Tu parte" };
  }
  // Only sign ordinary, one-sided bank/card expenses and income. For transfers,
  // exchanges, refunds and adjustments retain the original native legs.
  if (from && !to && row.type === "expense" && Number(row.amountFrom) >= 0) return { main: `−${from}` };
  if (to && !from && row.type === "credit_expense" && Number(row.amountTo) >= 0) return { main: `−${to}` };
  if (to && !from && row.type === "income" && Number(row.amountTo) >= 0) return { main: `+${to}` };
  return { main: from ?? to ?? "—", secondary: from && to ? `→ ${to}` : undefined };
}

function HistoryMovement({row, client, onRefresh, onRepair, onCorrect}: {
  row: HistoryRow; client: FeatureClient; onRefresh: () => void; onRepair: () => void; onCorrect: () => void;
}) {
  const amounts = amountParts(row);
  const shared = isSharedExpense(row);
  const fullDescription = row.description || MOVEMENT_TYPE_LABELS[row.type] || "Movimiento";
  const title = fullDescription.split(" · ")[0] || fullDescription;
  const hasPendingNote = /pendiente (?:de )?conciliar/i.test(fullDescription);
  const Icon = row.type === "income" ? ArrowDownLeft : row.type === "expense" || row.type === "credit_expense" ? ArrowUpRight : row.type === "contact_expense" ? WalletCards : ArrowLeftRight;
  const recoveryCurrency = row.type === "credit_expense" ? row.currencyTo : row.currencyFrom;
  return <article className="history-movement">
    <details className="history-row-detail">
      <summary className="history-row-summary">
        <span className="history-row-icon"><Icon size={18} aria-hidden="true" /></span>
        <span className="history-row-text">
          <strong className="history-row-title">{title}</strong>
          <span className="history-row-meta">{[row.accountFrom, row.accountTo].filter(Boolean).join(" → ")}{(row.accountFrom || row.accountTo) ? " · " : ""}{row.bucket ?? "Sin sobre"}</span>
          {hasPendingNote && <span className="history-row-note">Nota: pendiente de conciliar</span>}
          {shared && row.sharedWith && <span className="history-row-meta">Compartido con {row.sharedWith}</span>}
        </span>
        <span className="history-row-amount">
          <strong>{amounts.main}</strong>
          {amounts.secondary && <span>{amounts.secondary}</span>}
          {amounts.caption && <small>{amounts.caption}</small>}
        </span>
        <ChevronDown className="history-row-chevron" size={16} aria-hidden="true" />
        {shared && row.type !== "contact_expense" && row.ownAmount != null && row.ownCurrency && <span className="history-row-share">
          Tu parte: {formatCurrency(row.ownAmount, row.ownCurrency)}
          {row.aRecuperar && Number(row.aRecuperar) > 0 && recoveryCurrency && <> · A recuperar al registrar: {formatCurrency(row.aRecuperar, recoveryCurrency)}</>}
        </span>}
      </summary>
      <div className="history-row-expanded">
        {row.description && row.description !== title && <p className="history-full-description">{row.description}</p>}
        <p className="history-row-meta">{MOVEMENT_TYPE_LABELS[row.type]} · {movementDate(row)}</p>
        {shared ? <SharedExpenseDetail row={row} /> : row.ownAmount != null && row.ownCurrency && <p>Gasto propio: {formatCurrency(row.ownAmount, row.ownCurrency)}</p>}
        <div className="history-row-actions">
          {row.source === "card_payment" && row.type === "credit_payment" && <ReverseCardPayment movementId={row.id} client={client} onSaved={onRefresh} />}
          {row.type === "expense" && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={onCorrect}>Corregir pago a tarjeta</button>}
          {row.type === "exchange" && row.accountFrom && row.accountTo && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={onRepair}>Convertir asignaciones</button>}
        </div>
        <details className="history-reference"><summary>Referencia y clasificación</summary><small>
          {row.ruleInfo && <span>Regla: {row.ruleInfo.name} · {row.ruleInfo.reason} · <a href={`/reglas?movementId=${row.id}`} className="underline">Corregir clasificación</a> </span>}
          {row.source} · {row.id}
        </small></details>
      </div>
    </details>
  </article>;
}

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
  const activeFilterCount = Object.entries(filters).filter(([key, value]) => key !== "q" && key !== "page" && value !== undefined && value !== "").length;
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
    <section className="history-view space-y-4" aria-label="Historial de movimientos">
      {paymentId && <PaymentCorrectionDialog movementId={paymentId} client={client} onClose={() => setPaymentId(null)} onSaved={() => setFilters(old => ({ ...old }))} />}
      {repairId && <FxRepairDialog exchangeId={repairId} client={client} onClose={() => setRepairId(null)} onSaved={() => setFilters(old => ({ ...old }))} />}
      <header>
        {origin && <FeatureLink href={`/${origin.kind === "account" ? "accounts" : "buckets"}/${origin.id}`}
          className="flex min-h-11 w-fit items-center text-sm text-primary">
          {origin.kind === "account" ? "Volver a la cuenta" : "Volver al sobre"}
        </FeatureLink>}
        <div className="history-heading"><h1>Historial</h1>{result && <span>{result.count} movimientos</span>}</div>
      </header>
      <form
        onSubmit={(event) => event.preventDefault()}
        className="history-filters"
      >
        <div className="history-search-controls">
        <label className="history-search">
          <span className="sr-only">Comercio, descripción, persona o importe</span><Search size={18} aria-hidden="true" />
          <input
            className="w-full"
            placeholder="Buscar movimiento"
            value={filters.q ?? ""}
            onChange={(e) => change("q", e.target.value)}
          />
        </label>
        </div>
        <details className="history-advanced" open={Boolean(origin || Object.keys(filtersFromUrl(initialSearch)).some(key => key !== "q" && key !== "page"))}><summary><SlidersHorizontal size={16} aria-hidden="true" /> Filtros{activeFilterCount > 0 && <span className="history-filter-count">{activeFilterCount}</span>} <ChevronDown size={14} aria-hidden="true" /></summary><div className="history-filter-grid">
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
            <details className="history-totals">
              <summary><span><strong>Resumen de movimientos</strong><small>Entradas, salidas y transferencias · página {result.page + 1}</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="history-totals-body">
                {result.totals.map((total) => <p key={total.currency}>{total.currency}: salidas {formatCurrency(total.outgoing, total.currency)} · entradas {formatCurrency(total.incoming, total.currency)}</p>)}
                <p className="text-xs text-muted-foreground">Entradas y salidas de las cuentas seleccionadas, incluidas las transferencias. Para ver ingresos y gastos propios, abrí Reportes.</p>
              </div>
            </details>
            {result.rows.length === 0 && (
              <p>
                No encontramos movimientos. Probá ampliar el período o limpiar
                los filtros.
              </p>
            )}
            <div className="history-list">
              {result.rows.map((row, index) => <React.Fragment key={row.id}>
                {(index === 0 || movementDate(result.rows[index - 1]!) !== movementDate(row)) && <h2 className="history-date">{movementDate(row)}</h2>}
                <HistoryMovement row={row} client={client}
                  onRefresh={() => setFilters(old => ({ ...old }))}
                  onRepair={() => setRepairId(row.id)}
                  onCorrect={() => setPaymentId(row.id)}
                />
              </React.Fragment>)}
            </div>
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
