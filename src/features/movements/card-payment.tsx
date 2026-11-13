"use client";

import React, { useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { FeatureRequestError } from "@/features/shared/client";
import { cardPaymentApplyInput, type CardPaymentRequest, type CardPaymentInput } from "@/lib/card-payment";
import type { CardPaymentPreview, CardPaymentResult } from "@/server/services/card-payment";
import type { MovementOptions } from "./command";
import { money } from "@/lib/money";
import { formatCurrency } from "@/lib/format";
import { formatReserveAmount } from "@/features/buckets/payment-reserve";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type CardPaymentClient = Pick<FeatureClient, "cardPaymentPreview" | "cardPaymentApply" | "cardPaymentExchanges" | "cardPaymentReverse">;
const selectClass = "min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-sm focus-visible:outline-ring";
const normalized = (value: string) => value.trim().replace(",", ".");
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }

export function CardPaymentImpact({ preview: p }: { preview: CardPaymentPreview }) {
  const rows = [
    ["Saldo de la cuenta", p.before.account, p.after.account, p.currency],
    ["Deuda de tarjeta", p.before.debt, p.after.debt, p.currency],
    [`Reserva en ${p.currency}`, p.before.firm, p.after.firm, p.currency],
    [`Reserva en ${p.sourceCurrency}`, p.before.foreign, p.after.foreign, p.sourceCurrency],
    [`Fondos libres en ${p.currency}`, p.before.free, p.after.free, p.currency],
    [`Fondos libres en ${p.sourceCurrency}`, p.before.foreignFree, p.after.foreignFree, p.sourceCurrency],
    ["Cobertura estimada", p.before.coverage, p.after.coverage, p.currency],
  ];
  return <section aria-label="Vista previa del pago" className="space-y-4 text-sm">
    <p><strong>{p.account.name}</strong> → <strong>{p.card.name}</strong></p>
    <dl className="divide-y">
      {rows.map(([label, before, after, currency]) => <div key={label} className="py-2">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="flex flex-wrap justify-between gap-x-4 gap-y-1 tabular-nums"><span>Antes: {before === null ? "Sin cotización" : formatReserveAmount(before, currency!)}</span><strong>Después: {after === null ? "Sin cotización" : formatReserveAmount(after, currency!)}</strong></dd>
      </div>)}
    </dl>
    <p>Se asignan {formatReserveAmount(p.cover, p.currency)} de fondos libres y se liberan {formatReserveAmount(p.release, p.sourceCurrency)} de reserva extranjera.</p>
    {p.exchange && <p>Cambio vinculado: {formatReserveAmount(p.exchange.convertedFrom, p.sourceCurrency)} → {formatReserveAmount(p.exchange.convertedTo, p.currency)}. Cotización neta real: {p.exchange.netRate} {p.currency} por {p.sourceCurrency}. No registra otro cambio.</p>}
    {p.fxRateUsdArs && <p className="text-muted-foreground">Cobertura estimada con referencia de 1 USD = {formatCurrency(p.fxRateUsdArs, "ARS")}. La reserva extranjera no es liquidez en la cuenta del pago. Si cambia la cotización, puede faltar cobertura.</p>}
    {p.insufficientAccount && <p role="alert" className="font-medium text-destructive">El saldo registrado de la cuenta no alcanza. Podés registrar el pago ya realizado; la cuenta quedará negativa. Revisá los movimientos bancarios pendientes.</p>}
    {money(p.budgetShortfall).gt(0) && <p role="alert" className="font-medium text-destructive">Faltante presupuestario: {formatReserveAmount(p.budgetShortfall, p.currency)}. La reserva queda negativa; no se toman fondos de otros sobres.</p>}
    {p.remainingCoverageGap !== null && money(p.remainingCoverageGap).gt(0) && <p>Falta cobertura estimada por {formatReserveAmount(p.remainingCoverageGap, p.currency)}.</p>}
    {money(p.after.debt).lt(0) && <p>La tarjeta queda con saldo a favor de {formatCurrency(money(p.after.debt).abs().toString(), p.currency)}. Ese crédito no suma efectivo a tus cuentas.</p>}
  </section>;
}

export function ReverseCardPayment({ movementId, client, onSaved }: { movementId: string; client: Pick<CardPaymentClient, "cardPaymentReverse">; onSaved: () => void }) {
  const [done, setDone] = useState(false);
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const inFlight = useRef(false);
  async function reverse() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try { await client.cardPaymentReverse({ movementId }); setConfirm(false); setDone(true); onSaved(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No pudimos confirmar la reversión. Reintentá para recuperar el resultado."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <div className="space-y-2 text-sm">
    {error && <p role="alert">{error}</p>}
    {done ? <p role="status">Pago revertido.</p> : confirm ? <><p>Se revertirán el registro del pago y sus ajustes presupuestarios. No ordena una devolución bancaria. Si los fondos fueron usados, habrá que reponerlos.</p><div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => void reverse()}>{busy ? "Revirtiendo…" : "Confirmar reversión"}</Button><Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Cancelar</Button></div></>
      : <Button variant="outline" onClick={() => setConfirm(true)}>Revertir pago</Button>}
  </div>;
}

export function CardPaymentForm({ options, client, ownerId, onSaved, onBack }: {
  options: MovementOptions; client: CardPaymentClient; ownerId?: string; onSaved: () => void; onBack: () => void;
}) {
  const [accountFromId, setFrom] = useState(""), [accountToId, setTo] = useState("");
  const [amount, setAmount] = useState(""), [date, setDate] = useState(today);
  const [useFreeFunds, setFree] = useState(true), [releaseExcess, setRelease] = useState(true), [keepForeign, setKeep] = useState("0");
  const [exchangeId, setExchange] = useState(""), [exchangeAmount, setExchangeAmount] = useState("");
  const [exchanges, setExchanges] = useState<Awaited<ReturnType<CardPaymentClient["cardPaymentExchanges"]>>>([]);
  const [exchangeError, setExchangeError] = useState("");
  const [preview, setPreview] = useState<CardPaymentPreview | null>(null), [result, setResult] = useState<CardPaymentResult | null>(null);
  const [request, setRequest] = useState<CardPaymentRequest | null>(null), [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const inFlight = useRef(false);
  const storageKey = ownerId ? `buckets:card-payment:${ownerId}` : null;
  useEffect(() => {
    if (!storageKey) return;
    try { const raw = sessionStorage.getItem(storageKey); if (raw) { const parsed = cardPaymentApplyInput.parse(JSON.parse(raw)); setRequest(parsed); setUncertain(true); } }
    catch { try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ } }
  }, [storageKey]);
  useEffect(() => {
    let active = true; setExchanges([]); setExchange(""); setExchangeAmount(""); setExchangeError("");
    if (accountToId) client.cardPaymentExchanges({ cardId: accountToId }).then(rows => { if (active) setExchanges(rows); }).catch(() => { if (active) setExchangeError("No pudimos cargar cambios registrados. Podés continuar sin vincular uno o volver a elegir la tarjeta para reintentar."); });
    return () => { active = false; };
  }, [accountToId, client]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cardRef = useRef<HTMLSelectElement>(null);
  const stage = result ? "result" : uncertain ? "uncertain" : preview ? "preview" : "edit";
  const previousStage = useRef(stage);
  useEffect(() => {
    if (previousStage.current !== stage) {
      (stage === "edit" ? cardRef.current : headingRef.current)?.focus();
      previousStage.current = stage;
    }
  }, [stage]);
  const pendingCard = options.accounts.find(a => a.id === request?.accountToId);
  const pendingAccount = options.accounts.find(a => a.id === request?.accountFromId);
  const pendingCurrency = pendingCard?.currency ?? pendingAccount?.currency;
  const card = options.accounts.find(a => a.id === accountToId);
  const currency = card?.currency ?? "ARS", foreign = currency === "ARS" ? "USD" : "ARS";
  function clearPending() { if (storageKey) { try { sessionStorage.removeItem(storageKey); } catch { /* Memory retry still works. */ } } }
  async function review(event: React.FormEvent) {
    event.preventDefault(); if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      if (!navigator.onLine) throw new Error("Conectate para revisar los saldos actuales. Este pago no se envía a la cola offline.");
      const input: CardPaymentInput = { accountFromId, accountToId, amount: normalized(amount), occurredAt: new Date(`${date}T12:00:00`).toISOString(), useFreeFunds, releaseExcess, keepForeign: normalized(keepForeign) || "0",
        ...(exchangeId ? { exchange: { id: exchangeId, amountFrom: normalized(exchangeAmount) } } : {}) };
      const p = await client.cardPaymentPreview(input);
      setPreview(p); setRequest({ ...input, previewToken: p.previewToken, clientMutationId: crypto.randomUUID() });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Revisá los datos del pago."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function apply() {
    if (!request || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      if (!navigator.onLine) throw new Error("Conectate para confirmar el resultado del pago.");
      if (storageKey) { try { sessionStorage.setItem(storageKey, JSON.stringify(request)); } catch { /* Keep request in memory. */ } }
      const saved = await client.cardPaymentApply(request);
      clearPending(); setUncertain(false); setResult(saved); setRequest(null); setPreview(null);
      try { onSaved(); } catch { setError("El pago se guardó. Volvé a cargar la pantalla para actualizar los saldos."); }
    } catch (cause) {
      // A rejection of an uncertain retry cannot prove an earlier attempt failed,
      // except CONFLICT: the same key is checked before state/preview validation.
      const status = cause instanceof FeatureRequestError ? cause.status : null;
      if (status === 409 || (!uncertain && status !== null && [400, 401, 403, 404, 422].includes(status))) { clearPending(); setRequest(null); setPreview(null); setUncertain(false); }
      else setUncertain(true);
      setError(cause instanceof Error ? cause.message : "No sabemos si el pago se guardó.");
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="mx-auto max-w-2xl space-y-5 rounded-xl border bg-card p-4 sm:p-6" aria-label="Registrar pago de tarjeta">
    <div><h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold">{stage === "preview" ? "Revisar pago" : "Registrar pago"}</h2><p className="mt-2 text-sm text-muted-foreground">Registrá un pago que ya realizaste. No ordena una transacción bancaria.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {result ? <><p role="status">{result.reversed ? "Pago revertido." : "Pago y ajustes registrados."}</p>{!result.reversed && <CardPaymentImpact preview={result.preview} />}{!result.reversed && <ReverseCardPayment movementId={result.movementId} client={client} onSaved={() => { setResult({ ...result, reversed: true }); onSaved(); }} />}<Button variant="outline" onClick={onBack}>Volver a movimientos</Button></>
      : uncertain ? <><p>Hay un pago pendiente de confirmar: {request && (pendingCurrency ? formatCurrency(request.amount, pendingCurrency) : `${request.amount} en moneda del pago`)} · {request && new Date(request.occurredAt).toLocaleDateString("es-AR")}. {pendingAccount?.name ?? "Cuenta del pago"} → {pendingCard?.name ?? "Tarjeta"}. Recuperar el resultado consulta el registro existente sin duplicarlo.</p><Button disabled={busy} onClick={() => void apply()}>{busy ? "Confirmando…" : "Recuperar resultado del pago"}</Button></>
      : preview && request ? <><p className="font-medium">Pago: {formatCurrency(request.amount, preview.currency)} · {new Date(request.occurredAt).toLocaleDateString("es-AR")}</p><CardPaymentImpact preview={preview} /><div className="flex flex-col gap-2 sm:flex-row-reverse"><Button disabled={busy} onClick={() => void apply()}>{busy ? "Registrando…" : "Confirmar y registrar pago"}</Button><Button variant="outline" disabled={busy} onClick={() => { setPreview(null); setRequest(null); }}>Volver a editar</Button><Button variant="ghost" disabled={busy} onClick={onBack}>Cancelar</Button></div></>
        : <form onSubmit={review} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="card-payment-card">Tarjeta</Label><select ref={cardRef} id="card-payment-card" className={selectClass} value={accountToId} onChange={e => { setTo(e.target.value); setFrom(""); }} required><option value="">Elegí una tarjeta</option>{options.accounts.filter(a => a.type === "credit_card").map(a => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></div>
            <div className="space-y-2"><Label htmlFor="card-payment-account">Cuenta del pago</Label><select id="card-payment-account" className={selectClass} value={accountFromId} onChange={e => setFrom(e.target.value)} required><option value="">Elegí una cuenta</option>{options.accounts.filter(a => a.type !== "credit_card" && (!card || a.currency === card.currency)).map(a => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></div>
            <div className="space-y-2"><Label htmlFor="card-payment-amount">Importe ({currency})</Label><Input id="card-payment-amount" inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} /><p className="text-xs text-muted-foreground">Coma o punto decimal, sin separador de miles.</p></div>
            <div className="space-y-2"><Label htmlFor="card-payment-date">Fecha del pago</Label><Input id="card-payment-date" type="date" required value={date} onChange={e => setDate(e.target.value)} /></div>
          </div>
          <div className="space-y-3 border-y py-4 text-sm">
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={useFreeFunds} onChange={e => setFree(e.target.checked)} />Cubrir lo que falte con fondos libres en {currency}</label>
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={releaseExcess} onChange={e => setRelease(e.target.checked)} />Liberar sólo el excedente estimado en {foreign}</label>
            {releaseExcess && <div className="space-y-2"><Label htmlFor="card-payment-margin">Margen adicional a conservar ({foreign})</Label><Input id="card-payment-margin" inputMode="decimal" value={keepForeign} onChange={e => setKeep(e.target.value)} /></div>}
            <p className="text-muted-foreground">Si falta presupuesto, el pago se puede registrar igual. La vista previa muestra el faltante y los saldos antes y después.</p>
          </div>
          <details className="space-y-3"><summary className="min-h-11 cursor-pointer text-sm font-medium">Vincular un cambio ya registrado (opcional)</summary>
            <p className="text-sm text-muted-foreground">Elegí sólo el cambio que corresponde a este pago. Si usaste pesos de un ingreso, dejá esta opción vacía. No se crea una venta de moneda.</p>
            {exchangeError && <p role="status" className="text-sm">{exchangeError}</p>}
            <Label htmlFor="card-payment-exchange">Cambio registrado</Label><select id="card-payment-exchange" className={selectClass} value={exchangeId} onChange={e => { setExchange(e.target.value); setExchangeAmount(""); }}><option value="">Sin vincular cambio</option>{exchanges.map(e => <option key={e.id} value={e.id}>{e.occurredAt.slice(0, 10)} · {e.description ?? "Cambio"} · {e.amountFrom} {e.currencyFrom} → {e.amountTo} {e.currencyTo} · cupo {e.remainingFrom}</option>)}</select>
            {exchangeId && <div className="space-y-2"><Label htmlFor="card-payment-fx-amount">Reserva a vincular ({foreign})</Label><Input id="card-payment-fx-amount" inputMode="decimal" required value={exchangeAmount} onChange={e => setExchangeAmount(e.target.value)} /></div>}
          </details>
          <div className="flex flex-col gap-2 sm:flex-row"><Button type="submit" disabled={busy}>{busy ? "Revisando…" : "Revisar pago"}</Button><Button type="button" variant="outline" disabled={busy} onClick={onBack}>Cancelar</Button></div>
        </form>}
  </section>;
}
