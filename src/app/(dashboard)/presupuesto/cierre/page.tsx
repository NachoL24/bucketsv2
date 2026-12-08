"use client";

import Link from "next/link";
import { useState } from "react";

import { BudgetRestart } from "./budget-restart";
import { HistoricalEnvelopeOpening } from "./historical-envelope-opening";
import { HistoricalCardCheck } from "./historical-card-check";
import { HistoricalBudgetProjection } from "./historical-budget-projection";
import { formatNativeCurrency } from "@/lib/format-native-currency";
import { api } from "@/trpc/react";
import type { BudgetPlan } from "@/server/services/budget-close-preview";

type Protection = { protectedAccountIds: string[]; protectedBuckets: { bucketId: string; backingAccountId?: string }[] };

export default function BudgetClosePage() {
  const overview = api.overview.get.useQuery();
  const saved = api.overview.getBudgetCloseDraft.useQuery(undefined, { refetchOnWindowFocus: false });
  const [historicalMonth, setHistoricalMonth] = useState("");
  const [requestedMonth, setRequestedMonth] = useState<string>();
  const history = api.overview.getBudgetCloseCutoff.useQuery({ month: requestedMonth ?? "", reconstruct: true }, {
    enabled: requestedMonth !== undefined, refetchOnWindowFocus: false, retry: false,
  });
  const historical = requestedMonth && !history.isError && !history.isFetching ? history.data?.reconstruction : undefined;
  const utils = api.useUtils();
  const saveDraft = api.overview.saveBudgetCloseDraft.useMutation({
    onSuccess: () => utils.overview.getBudgetCloseDraft.invalidate(),
  });
  const draft = saved.data?.draft;
  const [accounts, setAccounts] = useState<string[]>([]);
  const [buckets, setBuckets] = useState<Record<string, string>>({});
  const [request, setRequest] = useState<Protection | null>(null);
  const [fixedPlan, setFixedPlan] = useState<BudgetPlan | undefined>();
  const [scenarioDraft, setScenarioDraft] = useState("");
  const [scenario, setScenario] = useState<string>();
  const query = api.overview.previewBudgetClose.useQuery({
    protectedAccountIds: request?.protectedAccountIds ?? [],
    protectedBuckets: request?.protectedBuckets ?? [],
    plan: fixedPlan,
    scenarioRateArsPerUsd: scenario,
  }, { enabled: request !== null, refetchOnWindowFocus: false, retry: false });
  const result = request ? query.data : undefined;
  const cash = overview.data?.accounts.filter((a) => a.type !== "credit_card") ?? [];
  const selectedCash = cash.filter((a) => accounts.includes(a.id));
  const protection: Protection = {
    protectedAccountIds: accounts,
    protectedBuckets: Object.entries(buckets).map(([bucketId, backingAccountId]) =>
      backingAccountId ? { bucketId, backingAccountId } : { bucketId }),
  };
  const clearPreview = () => { setRequest(null); setFixedPlan(undefined); setScenario(undefined); setScenarioDraft(""); };
  const format = (value: string | null) => value === null ? "Sin estimar"
    : new Intl.NumberFormat("es-AR", { style: "currency", currency: result?.currency ?? "ARS", currencyDisplay: "code" }).format(Number(value));

  return (
    <section className="mx-auto max-w-4xl space-y-6 pb-8">
      <header className="space-y-2">
        <Link href="/" className="text-sm text-muted-foreground underline">Volver al inicio</Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Previsualizar cierre</h1>
        <p className="max-w-xl text-sm text-muted-foreground">
          Simulá abrir el mes siguiente sin cambiar saldos, sobres ni movimientos.
        </p>
      </header>
      <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Vista previa histórica">
        <h2 className="font-semibold">Revisar un mes anterior</h2>
        <p className="text-sm text-muted-foreground">Reconstrucción según el libro actual. No está conciliada ni aplica cambios.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
          event.preventDefault();
          if (requestedMonth === historicalMonth) void history.refetch();
          else setRequestedMonth(historicalMonth);
        }}>
          <label className="grid gap-1 text-sm">Mes cerrado
            <input type="month" required value={historicalMonth} onChange={(event) => {
              setHistoricalMonth(event.currentTarget.value);
              setRequestedMonth(undefined);
            }} className="rounded border border-border bg-background px-2 py-1" />
          </label>
          <button type="submit" className="rounded border border-border px-3 py-1 text-sm">Revisar corte</button>
        </form>
        {requestedMonth && history.isFetching && <p role="status">Cargando corte…</p>}
        {requestedMonth && history.isError && <p role="alert">{history.error.message}</p>}
        {historical && (
          <div className="space-y-4 text-sm">
            <details>
              <summary className="cursor-pointer font-medium">Cuentas al corte ({history.data?.month})</summary>
              <ul className="mt-2 space-y-2">
                {historical.accounts.map((account) => (
                  <li key={account.id}>
                    <strong>{account.name}</strong>: {formatNativeCurrency(account.closingLedger, account.currency)}
                    {" · variación del mes siguiente: "}{formatNativeCurrency(account.followingMonthLedgerDelta, account.currency)}
                  </li>
                ))}
              </ul>
            </details>
            {history.data && <HistoricalBudgetProjection
              key={history.data.month}
              month={history.data.month}
              accounts={historical.accounts}
              protection={protection}
            />}
            {history.data && historical.cardActivity.length > 0 && <HistoricalCardCheck key={`card-${history.data.month}`}
              month={history.data.month} accounts={historical.accounts.filter(({ type }) => type === "credit_card")} />}
            {history.data && <HistoricalEnvelopeOpening key={history.data.month} month={history.data.month}
              nextMonth={history.data.nextMonth} envelopes={historical.envelopes} />}
            <div className="space-y-2">
              <h3 className="font-medium">Tarjetas por resumen</h3>
              <p className="text-muted-foreground">
                Solo actividad registrada en estos dos meses. Un pago vinculado no confirma que el resumen esté saldado.
              </p>
              {historical.cardActivity.map((card) => {
                const line = (activity: { charges: string; payments: string }) =>
                  `Cargos ${formatNativeCurrency(activity.charges, card.currency)} · pagos ${formatNativeCurrency(activity.payments, card.currency)}`;
                return <details key={card.id} className="rounded border border-border px-3 py-2">
                  <summary className="cursor-pointer font-medium">{card.name} ({card.currency})</summary>
                  <ul className="mt-2 space-y-2">
                    {card.statements.map((statement) => (
                      <li key={statement.id}>
                        <strong>Cierre {statement.closedOn} · vence {statement.dueOn}</strong>
                        <div>{history.data?.month}: {line(statement.closingMonth)}</div>
                        <div>{history.data?.nextMonth}: {line(statement.followingMonth)}</div>
                      </li>
                    ))}
                    <li>
                      <strong>Sin vincular a un resumen</strong>
                      <div>{history.data?.month}: {line(card.unlinked.closingMonth)}</div>
                      <div>{history.data?.nextMonth}: {line(card.unlinked.followingMonth)}</div>
                    </li>
                  </ul>
                </details>;
              })}
              {historical.cardActivity.length === 0 && <p>No hay tarjetas registradas.</p>}
            </div>
            <p className="text-muted-foreground">
              El objetivo de apertura es cero en los sobres comunes. Esta lectura no mueve dinero
              ni recalcula un «Para asignar» histórico.
            </p>
          </div>
        )}
      </section>
      <aside className="space-y-2 rounded-xl border border-border bg-card p-4" aria-label="Borrador mensual">
        <h2 className="font-semibold">Borrador guardado</h2>
        <p className="text-sm text-muted-foreground">
          Guardá los importes y las protecciones para volver a simular. El borrador no se aplica automáticamente ni se actualiza con gastos nuevos.
        </p>
        {saved.isError && <p role="alert">No se pudo consultar el borrador.</p>}
        {draft?.issue && <p role="alert">{draft.issue} El borrador no se aplicó.</p>}
        {draft?.input && (
          <button type="button" className="text-sm underline" onClick={() => {
            const input = draft.input;
            if (!input) return;
            const protection = { protectedAccountIds: input.protectedAccountIds, protectedBuckets: input.protectedBuckets };
            setAccounts(protection.protectedAccountIds);
            setBuckets(Object.fromEntries(protection.protectedBuckets.map((p) => [p.bucketId, p.backingAccountId ?? ""])));
            setFixedPlan(input.plan);
            setScenario(undefined);
            setScenarioDraft("");
            setRequest(protection);
          }}>Usar el borrador guardado ({draft.input.plan.month})</button>
        )}
      </aside>
      {overview.isPending ? <p role="status">Cargando cuentas y sobres…</p> : overview.isError ? (
        <p role="alert">No se pudieron cargar las cuentas y los sobres.</p>
      ) : (
        <form onSubmit={(e) => {
          e.preventDefault();
          setRequest({ protectedAccountIds: accounts, protectedBuckets: Object.entries(buckets).map(([bucketId, backingAccountId]) =>
            backingAccountId ? { bucketId, backingAccountId } : { bucketId },
          ) });
          if (request) void query.refetch();
        }} className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
          <h2 className="font-semibold">¿Qué plata no querés usar para gastar?</h2>
          <p className="text-sm text-muted-foreground">Marcá fondos de emergencia e inversiones. Si un sobre representa lo mismo que una cuenta, vinculalos para no descontarlos dos veces.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-1">
              <legend className="mb-2 text-sm font-medium">Cuentas protegidas</legend>
              {cash.map((account) => <label key={account.id} className="flex items-center gap-2 py-1 text-sm">
                <input type="checkbox" className="accent-primary" checked={accounts.includes(account.id)}
                  onChange={(e) => {
                    clearPreview();
                    const checked = e.currentTarget.checked;
                    setAccounts((current) => checked ? [...current, account.id] : current.filter((id) => id !== account.id));
                    if (!checked) setBuckets((current) => Object.fromEntries(Object.entries(current).map(([id, backing]) =>
                      [id, backing === account.id ? "" : backing],
                    )));
                  }} />
                {account.name} ({account.currency})
              </label>)}
            </fieldset>
            <fieldset className="space-y-1">
              <legend className="mb-2 text-sm font-medium">Sobres protegidos</legend>
              {overview.data?.buckets.filter((b) => !b.isPaymentBucket).map((bucket) => (
                <div key={bucket.id} className="py-1 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="accent-primary" checked={Object.hasOwn(buckets, bucket.id)}
                      onChange={(e) => {
                        clearPreview();
                        const checked = e.currentTarget.checked;
                        setBuckets((current) => {
                          const next = { ...current };
                          if (checked) next[bucket.id] = "";
                          else delete next[bucket.id];
                          return next;
                        });
                      }} />
                    {bucket.name} ({bucket.currency})
                  </label>
                  {Object.hasOwn(buckets, bucket.id) && selectedCash.length > 0 && (
                    <label className="mt-1 block text-xs text-muted-foreground">
                      Cuenta que respalda {bucket.name}
                      <select className="mt-1 block w-full rounded border border-input bg-background p-2 text-sm text-foreground"
                        value={buckets[bucket.id]} onChange={(e) => {
                          clearPreview();
                          setBuckets({ ...buckets, [bucket.id]: e.currentTarget.value });
                        }}>
                        <option value="">No se superpone con una cuenta marcada</option>
                        {selectedCash.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              ))}
            </fieldset>
          </div>
          <button type="submit" disabled={request !== null && query.isFetching}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {request !== null && query.isFetching ? "Calculando…" : fixedPlan ? "Recalcular con el plan fijo" : "Ver simulación"}
          </button>
        </form>
      )}
      {overview.data && <BudgetRestart key={JSON.stringify(protection)} protection={protection} />}
      {request && query.isError && <p role="alert">No pude calcular el cierre. Revisá la selección y volvé a intentar. Si cambió el mes o la moneda del presupuesto, volvé a cargar la propuesta.</p>}
      {fixedPlan && (
        <form className="space-y-3 rounded-xl border border-border bg-card p-4"
          onSubmit={(e) => { e.preventDefault(); setScenario(scenarioDraft.replace(",", ".")); }}>
          <label className="block text-sm font-medium">
            Simular otra cotización (ARS por USD)
            <input required inputMode="decimal" pattern="[0-9]{1,10}([.,][0-9]{1,8})?"
              value={scenarioDraft} onChange={(e) => setScenarioDraft(e.currentTarget.value)}
              className="mt-1 block max-w-full rounded border border-input bg-background p-2" />
          </label>
          <p className="text-xs text-muted-foreground">Esto no cambia la cotización guardada.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!Number(scenarioDraft.replace(",", ".")) || query.isFetching}
              className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">Simular cotización</button>
            <button type="button" className="text-sm underline" onClick={() => {
              setScenario(undefined); setScenarioDraft(""); setFixedPlan(undefined);
            }}>Volver a la propuesta actual</button>
          </div>
        </form>
      )}
      {result && (
        <div aria-label="Resultado de la simulación" className="space-y-4">
          <div className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-6">
            <h2 className="font-semibold">{result.currentMonth} → {result.nextMonth}</h2>
            <p className="text-sm text-muted-foreground">
              {result.planSource === "fixed_single_currency" ? "Plan fijo de simulación. Los sobres no cambian con la cotización ni se actualizan con movimientos nuevos." : "Propuesta basada en saldos actuales acumulados. No es un cierre histórico."}
              {result.reference.arsPerUsd ? ` Referencia ${result.reference.source === "scenario" ? "simulada" : "manual"}: ${result.reference.arsPerUsd} ARS por USD.` : ""}
            </p>
            {result.valuationIncomplete && <p role="status" className="text-sm text-warning">Falta una cotización válida para calcular los importes entre monedas.</p>}
            {Number(result.close.planCoverageGapBefore) > 0 && <p role="status" className="text-sm text-warning">Faltan {format(result.close.planCoverageGapBefore)} para cubrir el plan completo. No se recortó ningún sobre.</p>}
            {Number(result.close.realObligationShortfall) > 0 && <p role="status" className="text-sm text-warning">Los fondos no cubren todos los compromisos: faltan {format(result.close.realObligationShortfall)}.</p>}
            <dl className="grid gap-4 sm:grid-cols-3">
              {([
                ["Libre antes y después", result.close.totalSpendableAfter],
                ["Para asignar hoy", result.close.toAssignBefore],
                ["Para asignar al abrir", result.close.toAssignAfter],
              ] as const).map(([label, amount]) => <div key={label}>
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-xl font-semibold tabular-nums">{format(amount)}</dd>
              </div>)}
            </dl>
            {result.reusablePlan && request && saved.isSuccess && (
              <div className="space-y-2">
                <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50"
                  disabled={saveDraft.isPending || saved.isFetching} onClick={() => {
                    if (!result.reusablePlan) return;
                    saveDraft.mutate({ ...request, plan: result.reusablePlan, expectedRevision: draft?.revision ?? null });
                  }}>{draft ? "Reemplazar borrador guardado" : "Guardar como borrador del mes"}</button>
                {saveDraft.isSuccess && <p role="status" className="text-sm">Borrador guardado, sin modificar saldos.</p>}
                {saveDraft.isError && <div role="alert" className="space-y-1 text-sm">
                  <p>{saveDraft.error.message}</p>
                  <button type="button" className="underline" onClick={() => { saveDraft.reset(); void saved.refetch(); }}>
                    Volver a consultar el borrador
                  </button>
                </div>}
              </div>
            )}
            {result.reusablePlan && !fixedPlan && <button type="button" className="text-sm underline" onClick={() => setFixedPlan(result.reusablePlan ?? undefined)}>
              Fijar estos importes para comparar la cotización en esta sesión
            </button>}

          </div>
          <div className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-6">
            <h2 className="font-semibold">Qué sigue apartado</h2>
            <dl className="divide-y divide-border text-sm">
              {([
                ["Ahorros e inversiones", result.carried.protected],
                ["Deuda de tarjeta registrada", result.carried.postedCardDebt],
                ["Reintegros confirmados que cubren tarjeta", result.carried.confirmedCardCoverage],
                ["Cuotas futuras", result.carried.plannedInstallments],
                ["Reserva neta por deudas con personas", result.carried.contactPayables],
                ["Reservas de tarjeta pendientes de conciliar", result.carried.unreleasedLegacyCardReserve],
              ] as const).map(([label, amount]) => <div className="flex justify-between gap-4 py-2" key={label}><dt>{label}</dt><dd className="text-right tabular-nums">{format(amount)}</dd></div>)}
            </dl>
            {!!result.contactBudgetPositions?.length && <details className="text-sm">
              <summary className="cursor-pointer">Ver reserva por persona y moneda</summary>
              <ul className="mt-2 space-y-1">
                {result.contactBudgetPositions.map((row) => <li className="flex justify-between gap-4" key={row.contactId + ":" + row.currency}>
                  <span>{row.name} · {row.currency}</span>
                  <span className="tabular-nums">{row.netPayable === "0" ? "Sin reserva" : formatNativeCurrency(row.netPayable, row.currency)}</span>
                </li>)}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">Lo que te deben no se suma a tu efectivo. Si un reintegro compensa una deuda con esa persona, la misma plata no cubre también la tarjeta.</p>
            </details>}
            <p className="text-xs text-muted-foreground">Las cuotas futuras no son vencimientos confirmados. Un cargo manual sin vincular puede superponerse con una cuota prevista.</p>
          </div>
          <div className="overflow-auto rounded-xl border border-border bg-card p-4 sm:p-6">
            <table className="w-full min-w-80 text-sm">
              <caption className="mb-3 text-left text-base font-semibold">Sobres operativos</caption>
              <thead><tr>
                <th scope="col" className="py-2 text-left">Sobre</th>
                <th scope="col" className="px-2 text-right">Plan restante</th>
                <th scope="col" className="text-right">Al abrir</th>
              </tr></thead>
              <tbody>{result.close.envelopes.map((row) => <tr className="border-t border-border" key={row.bucketId}>
                <th scope="row" className="py-2 text-left font-normal">{row.name}</th>
                <td className="px-2 text-right tabular-nums">{format(row.remainingBefore)}</td>
                <td className="text-right tabular-nums">{format(row.openingBalance)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
