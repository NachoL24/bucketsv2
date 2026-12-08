"use client";

import { useState } from "react";
import { api } from "@/trpc/react";
import { formatNativeCurrency } from "@/lib/format-native-currency";

type Account = { id: string; name: string; currency: string; type: string; relevantAtCutoff: boolean };
type Protection = { protectedAccountIds: string[]; protectedBuckets: { bucketId: string; backingAccountId?: string }[] };
type BalanceFields = { opening: string; closing: string };
const blank: BalanceFields = { opening: "", closing: "" };
const normalize = (part: string) => part.trim().replace(",", ".") || undefined;
const notices: Record<string, string> = {
  ALREADY_CLOSED: "Este mes ya se cerró. El saldo actual ya incluye esa apertura.",
  CASH_ANCHORS_UNVERIFIED: "Faltan saldos de extracto o hay diferencias de caja.",
  NEXT_MONTH_ALREADY_RESET: "El mes siguiente ya tiene un reinicio. No se pueden superponer los dos ajustes.",
  UNSUPPORTED_ADJUSTMENT_SIZE: "Hay un ajuste que no se puede guardar con la precisión admitida.",
  NEXT_MONTH_IS_NOT_CURRENT: "Esta apertura no corresponde al mes actual.",
  ENVELOPE_RECALCULATION_REQUIRED: "Hay fondeos o reservas de tarjeta que requieren revisión.",
  STALE_FUNDING_CHOICES: "Cambió el historial de fondeos. Volvé a calcular la apertura y revisá las opciones.",
  MISSING_BUDGET_REFERENCE: "Falta la cotización de referencia para expresar todo en una moneda.",
  ARCHIVED_ENVELOPE_REVIEW: "Hay un sobre archivado con saldo que requiere revisión.",
  CARRY_CHANGED: "Hay una diferencia en las reservas que no se debe aplicar automáticamente.",
  INSTALLMENT_LINK_REVIEW: "Hay cuotas y cargos por el mismo importe: primero verificá si son el mismo movimiento.",
};

export function HistoricalBudgetProjection({ month, accounts, protection }: {
  month: string; accounts: Account[]; protection: Protection;
}) {
  const preview = api.overview.previewBudgetMonthCloseCandidate.useMutation();
  const utils = api.useUtils();
  const confirmation = api.overview.confirmBudgetMonthClose.useMutation({
    onSuccess: () => { void utils.invalidate(); },
  });
  const [fields, setFields] = useState<Record<string, BalanceFields>>({});
  const [submitted, setSubmitted] = useState<{ key: string; plan: Parameters<typeof preview.mutate>[0] } | null>(null);
  const [fundingChoices, setFundingChoices] = useState<Record<string, "new_funding" | "prior_deficit">>({});
  const [keepCoverage, setKeepCoverage] = useState(false);
  const [approvedKey, setApprovedKey] = useState<string | null>(null);
  const key = JSON.stringify({ month, fields, protection });
  const visible = submitted?.key === key;
  const fundingResolutionKey = JSON.stringify({ fundingChoices, keepCoverage });
  const [submittedFundingKey, setSubmittedFundingKey] = useState<string | null>(null);
  const fundingUnchanged = submittedFundingKey === null || submittedFundingKey === fundingResolutionKey;
  const approved = approvedKey === key && fundingUnchanged;
  const snapshot = visible && !preview.isPending && !preview.isError ? preview.data?.snapshot : undefined;
  const budget = snapshot?.currentBudget;
  const fundingReview = snapshot?.fundingReview;
  const newFundingByEnvelope = new Map(fundingReview?.ifNewFunding?.remainingByEnvelope.map(row => [row.bucketId, row.remaining]));
  const compensationByEnvelope = new Map(fundingReview?.ifPriorDeficitCompensation?.remainingByEnvelope.map(row => [row.bucketId, row.remaining]));
  const disputedEnvelopes = snapshot?.opening?.envelopes.filter(row => row.priorDeficitFunding) ?? [];
  const hasCardReview = snapshot?.opening?.envelopes.some(row => row.needsCoverageRecalculation) ?? false;
  const cash = accounts.filter(a => a.type !== "credit_card" && a.relevantAtCutoff);
  const number = (value: string | null) => value === null || !budget
    ? "Sin estimar" : formatNativeCurrency(value, budget.currency);
  const field = (id: string, which: keyof BalanceFields, value: string) => {
    setApprovedKey(null);
    setFields(previous => ({ ...previous, [id]: { ...(previous[id] ?? blank), [which]: value } }));
  };
  return (
    <details className="space-y-3 rounded-md border border-border px-3 py-2">
      <summary className="min-h-11 cursor-pointer content-center font-medium">Ver apertura del presupuesto</summary>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        const accountAnchors = cash.flatMap<{ accountId: string; currency: "ARS" | "USD"; opening?: string; closing?: string }>(({ id, currency }) => {
          if (currency !== "ARS" && currency !== "USD") return [];
          const { opening, closing } = fields[id] ?? blank;
          if (!normalize(opening) && !normalize(closing)) return [];
          return [{ accountId: id, currency, opening: normalize(opening), closing: normalize(closing) }];
        });
        preview.reset();
        confirmation.reset();
        setApprovedKey(null);
        setFundingChoices({});
        setKeepCoverage(false);
        setSubmittedFundingKey(null);
        const plan = { month, accountAnchors, ...protection };
        setSubmitted({ key, plan });
        preview.mutate(plan);
      }}>
        <p className="text-muted-foreground">Las tarjetas se revisan por resumen. Las cuentas de débito y las billeteras no se cierran: se usan los saldos registrados en Buckets. Para proteger ahorro, elegí las cuentas y sobres en el formulario de abajo.</p>
        {cash.length > 0 && <details className="space-y-3">
          <summary className="min-h-11 cursor-pointer content-center font-medium">Comparar saldos de caja (opcional)</summary>
          <p className="text-muted-foreground">Si querés contrastar un extracto, ingresá los saldos en la moneda de esa cuenta. No hace falta completarlos y las diferencias no cambian ni bloquean la apertura.</p>
          {cash.map(({ id, name, currency }) => {
            const evidence = snapshot?.cashEvidence?.accounts.find(a => a.accountId === id);
            const labels: Record<string, string> = { match: "Coincide", missing: "Sin referencia", mismatch: "No coincide", currency_mismatch: "Moneda distinta" };
            return (
              <fieldset key={id} className="grid gap-2 rounded border border-border px-3 pb-3 pt-1 sm:grid-cols-2">
                <legend className="px-1 font-medium">{name} ({currency})</legend>
                {([["opening", "Apertura"], ["closing", "Fin de mes"]] as const).map(([which, label]) => (
                  <div key={which} className="grid gap-1">
                    <label className="grid gap-1">
                      {label}
                      <input inputMode="decimal" autoComplete="off" value={(fields[id] ?? blank)[which]}
                        aria-describedby={evidence ? `budget-close-${id}-${which}` : undefined}
                        onChange={event => field(id, which, event.currentTarget.value)}
                        className="min-h-11 min-w-0 rounded border border-border bg-background px-2" />
                    </label>
                    {evidence && <span id={`budget-close-${id}-${which}`} className="text-muted-foreground">{labels[evidence[which]]}</span>}
                  </div>
                ))}
              </fieldset>
            );
          })}
        </details>}
        <button type="submit" disabled={preview.isPending || confirmation.isPending}
          className="min-h-11 rounded border border-border px-3 disabled:opacity-50">Calcular apertura</button>
      </form>
      {visible && preview.isPending && <p role="status">Calculando apertura…</p>}
      {visible && preview.isError && <p role="alert">No pude calcular la apertura. Revisá los saldos y el mes que elegiste.</p>}
      {visible && budget && (
        <div className="space-y-2" aria-live="polite">
          <h3 className="font-semibold">Para asignar ({budget.currency})</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
            <dt>Sin cambiar el mes</dt><dd>{number(budget.toAssignBefore)}</dd>
            <dt>Con la apertura simulada</dt><dd>{number(budget.toAssignAfter)}</dd>
            <dt>Total disponible para gastar</dt><dd>{number(budget.totalSpendable)}</dd>
          </dl>
          {preview.data?.blockers.some(code => notices[code]) && <ul className="list-disc space-y-1 pl-5">
            {preview.data.blockers.flatMap(code => notices[code] ? [<li key={code}>{notices[code]}</li>] : [])}
          </ul>}
          {fundingReview?.ifNewFunding && <details open>
            <summary className="min-h-11 cursor-pointer content-center font-medium">Cómo cambia según el destino del fondeo</summary>
            <p className="text-muted-foreground">Son escenarios, no saldos confirmados. Conservan la cobertura ya registrada en las tarjetas. Solo cambia qué parte del fondeo queda en los sobres del mes abierto.</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
              <dt>Para asignar si todo fue fondeo nuevo</dt><dd>{number(fundingReview.ifNewFunding.toAssign)}</dd>
              {fundingReview.ifPriorDeficitCompensation && <>
                <dt>Para asignar si se cubrió el máximo del negativo anterior</dt>
                <dd>{number(fundingReview.ifPriorDeficitCompensation.toAssign)}</dd>
              </>}
            </dl>
            {fundingReview.ifPriorDeficitCompensation && disputedEnvelopes.length > 0 && <ul className="space-y-1">
              {disputedEnvelopes.map(row => <li key={row.id}>
                <strong>{row.name}:</strong> {number(newFundingByEnvelope.get(row.id) ?? null)} con fondeo nuevo;
                {" "}{number(compensationByEnvelope.get(row.id) ?? null)} si se compensó el máximo anterior.
              </li>)}
            </ul>}
            {fundingReview.ifNewFunding.planCoverageGap !== null && fundingReview.ifNewFunding.planCoverageGap !== "0" &&
              <p>Falta cubrir {number(fundingReview.ifNewFunding.planCoverageGap)} del plan si todo fue fondeo nuevo.</p>}
            {fundingReview.ifPriorDeficitCompensation?.planCoverageGap && fundingReview.ifPriorDeficitCompensation.planCoverageGap !== "0" &&
              <p>Falta cubrir {number(fundingReview.ifPriorDeficitCompensation.planCoverageGap)} del plan si se compensó el máximo del negativo anterior.</p>}
          </details>}
          {(disputedEnvelopes.length > 0 || hasCardReview) && <fieldset className="space-y-2" disabled={confirmation.isPending}>
            <legend className="font-medium">Revisar el destino de los fondeos</legend>
            {disputedEnvelopes.map(row => <label key={row.id} className="grid gap-1">
              {row.name}
              <select className="min-h-11 rounded border border-border bg-background px-2"
                value={fundingChoices[row.id] ?? ""}
                onChange={event => {
                  const value = event.currentTarget.value;
                  setApprovedKey(null);
                  setFundingChoices(previous => {
                    const next = { ...previous };
                    if (value === "new_funding" || value === "prior_deficit") next[row.id] = value;
                    else delete next[row.id];
                    return next;
                  });
                }}>
                <option value="">Elegí qué pasó</option>
                <option value="prior_deficit">Tapó el negativo anterior hasta donde alcanzaba</option>
                <option value="new_funding">Se asignó para el mes nuevo</option>
              </select>
            </label>)}
            {hasCardReview && <label className="flex items-center gap-2">
              <input type="checkbox" checked={keepCoverage} onChange={event => {
                setApprovedKey(null);
                setKeepCoverage(event.currentTarget.checked);
              }} />
              Mantener las reservas de tarjeta ya registradas, sin recalcular compras pasadas.
            </label>}
            <button type="button" className="min-h-11 rounded border border-border px-3 disabled:opacity-50"
              disabled={!submitted || (hasCardReview && !keepCoverage) || disputedEnvelopes.some(row => !fundingChoices[row.id])}
              onClick={() => {
                if (!submitted) return;
                const plan = { ...submitted.plan, fundingResolution: {
                  preservePostedCardCoverage: keepCoverage,
                  allocations: disputedEnvelopes.map(row => ({ bucketId: row.id, use: fundingChoices[row.id]! })),
                } };
                setApprovedKey(null);
                confirmation.reset();
                setSubmittedFundingKey(fundingResolutionKey);
                setSubmitted({ key, plan });
                preview.mutate(plan);
              }}>Recalcular con estas decisiones</button>
          </fieldset>}
          {fundingUnchanged && snapshot?.fundingResolution && <div className="space-y-1">
            <p>Los fondeos revisados ya están incluidos en esta simulación. No se editaron los cargos ni los pagos.</p>
            {disputedEnvelopes.length > 0 && <ul className="space-y-1">
              {disputedEnvelopes.map(row => {
                const plan = snapshot.fundingResolution;
                const remaining = plan?.remainingByEnvelope.find(item => item.bucketId === row.id)?.remaining;
                const released = plan?.releasedFunding.filter(item => item.bucketId === row.id) ?? [];
                return <li key={row.id}><strong>{row.name}:</strong> {number(remaining ?? null)} después de gastos y cuotas.
                  {released.length > 0 && <> Fondeo que no se arrastra: {released.map(item => formatNativeCurrency(item.amount, item.currency)).join(" + ")}.</>}
                </li>;
              })}
            </ul>}
          </div>}
          <details>
            <summary className="min-h-11 cursor-pointer content-center font-medium">Qué se conserva</summary>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
              <dt>Ahorro protegido</dt><dd>{number(budget.carried.protected)}</dd>
              <dt>Deuda de tarjeta registrada</dt><dd>{number(budget.carried.postedCardDebt)}</dd>
              <dt>Reintegros de tarjeta confirmados</dt><dd>{number(budget.carried.confirmedCardCoverage)}</dd>
              <dt>Cuotas todavía no registradas</dt><dd>{number(budget.carried.plannedInstallments)}</dd>
              <dt>Lo que debés a personas</dt><dd>{number(budget.carried.contactPayables)}</dd>
            </dl>
            <p className="mt-2 text-muted-foreground">{snapshot?.installments.posted.length ?? 0} cuotas ya registradas en este período; no se vuelven a sumar como futuras.</p>
            {snapshot?.installments.possibleOverlaps.length ? <ul className="mt-2 list-disc pl-4">
              {snapshot.installments.possibleOverlaps.map(item => <li key={item.id}>{formatNativeCurrency(item.amount, item.currency)} · {item.dueOn}. Encontré {item.charges.length} cargo(s) por el mismo importe.</li>)}
            </ul> : null}
          </details>
          {confirmation.isSuccess ? <p role="status">Cierre guardado para {confirmation.data.month}. No se movió plata.</p>
            : <p className="text-muted-foreground">Es una simulación. No se cambiaron saldos, sobres ni movimientos.</p>}
          {!confirmation.isSuccess && fundingUnchanged && preview.data?.canApply && preview.data.previewHash && submitted && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Una vez cerrado, no se pueden agregar ni editar movimientos monetarios anteriores al corte ni el fondeo del período cerrado. Anotá cualquier corrección antes de aplicar.</p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={approved && visible} onChange={event => setApprovedKey(event.currentTarget.checked ? key : null)} />
                Confirmo este cierre y los importes de la vista previa.
              </label>
              <button type="button" className="min-h-11 rounded border border-border px-3 disabled:opacity-50"
                disabled={!approved || confirmation.isPending || confirmation.isError}
                onClick={() => {
                  const previewHash = preview.data?.previewHash;
                  if (approved && visible && previewHash) confirmation.mutate({ plan: submitted.plan, previewHash, confirm: true });
                }}>Aplicar cierre mensual</button>
              {confirmation.isError && <p role="alert">No se pudo cerrar. Volvé a calcular la apertura antes de reintentar.</p>}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
