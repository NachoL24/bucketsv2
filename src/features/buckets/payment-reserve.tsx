"use client";

import React, { useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/format";
import { fxConvert, money } from "@/lib/money";

type Currency = "ARS" | "USD";
export type PaymentReserveClient = Pick<FeatureClient, "bucketPreviewPaymentRelease" | "bucketReleasePaymentReserve">;
type Preview = Awaited<ReturnType<PaymentReserveClient["bucketPreviewPaymentRelease"]>>;
const pendingKey = (bucketId: string, currency: string) => `buckets:payment-reserve:${bucketId}:${currency}`;
function clearPending(bucketId: string, currency: string) {
  try { sessionStorage.removeItem(pendingKey(bucketId, currency)); window.dispatchEvent(new Event("buckets:reserve-pending")); } catch { /* Storage can be unavailable. */ }
}
export function usePendingPaymentReserve(bucketId: string, currency: Currency) {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const check = () => { try { setPending(sessionStorage.getItem(pendingKey(bucketId, currency)) !== null); } catch { setPending(false); } };
    check(); window.addEventListener("buckets:reserve-pending", check);
    return () => window.removeEventListener("buckets:reserve-pending", check);
  }, [bucketId, currency]);
  return pending;
}
type Request = { bucketId: string; sourceCurrency: Currency; amount: string; previewToken: string; clientMutationId: string };

export function formatReserveAmount(amount: string, currency: string) {
  const [whole, fraction] = money(amount).toFixed(4).split(".");
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction}`;
}

export function PaymentReserveSummary({ currency, firm, debt, slices, fxRateUsdArs }: {
  currency: Currency; firm: string; debt: string | null; slices: Array<{ currency: string; amount: string }>; fxRateUsdArs: string | null;
}) {
  const foreign = slices.filter(slice => !money(slice.amount).isZero());
  const hasRate = fxRateUsdArs !== null && money(fxRateUsdArs).gt(0);
  const coverage = foreign.length === 0 ? money(firm) : hasRate
    ? foreign.reduce((sum, slice) => sum.plus(fxConvert(money(slice.amount), slice.currency, currency, money(fxRateUsdArs!))), money(firm)) : null;
  return <div className="space-y-3 text-sm">
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
      <div><dt className="text-muted-foreground">Deuda pendiente</dt><dd className="break-words font-semibold tabular-nums">{formatCurrency(debt ?? "0", currency)}</dd></div>
      <div><dt className="text-muted-foreground">Reservado en {currency}</dt><dd className="break-words font-medium tabular-nums">{formatCurrency(firm, currency)}</dd></div>
      {foreign.map(slice => <div key={slice.currency} className="col-span-2"><dt className="text-muted-foreground">Reservado en {slice.currency}</dt><dd className="break-words font-medium tabular-nums">{formatReserveAmount(slice.amount, slice.currency)}</dd></div>)}
    </dl>
    {foreign.length > 0 && <div className="border-t pt-3">
      <p>{coverage ? <>Cobertura estimada: <strong className="tabular-nums">{formatCurrency(coverage.toString(), currency)}</strong></> : "Falta una cotización de referencia para estimar la cobertura."}</p>
      {hasRate && <p className="mt-1 text-xs text-muted-foreground">Referencia: 1 USD = {formatCurrency(fxRateUsdArs!, "ARS")}. La cobertura puede cambiar con la cotización.</p>}
      <p className="mt-2 text-xs text-muted-foreground">La reserva en otra moneda no es dinero convertido ni un pago registrado.</p>
    </div>}
  </div>;
}

export function PaymentReserveDialog({ bucketId, sourceCurrency, client, onClose, onSaved }: {
  bucketId: string; sourceCurrency: Currency; client: PaymentReserveClient; onClose: () => void; onSaved: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [stale, setStale] = useState(false);
  const [retryRejected, setRetryRejected] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<Request | null>(null);
  const inFlight = useRef(false);
  const scope = useRef(`${bucketId}:${sourceCurrency}`);
  scope.current = `${bucketId}:${sourceCurrency}`;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setPreview(null); setStale(false); setUncertain(false); setRetryRejected(false); setSaved(null); setBusy(false); inFlight.current = false; request.current = null;
    let pending: Request | null = null;
    try {
      const raw = sessionStorage.getItem(pendingKey(bucketId, sourceCurrency));
      if (raw) {
        const stored = JSON.parse(raw) as { version?: number; request?: Request };
        const candidate = stored.request;
        if (stored.version === 1 && candidate?.bucketId === bucketId && candidate.sourceCurrency === sourceCurrency
          && typeof candidate.amount === "string" && /^\d+(?:\.\d{1,4})?$/.test(candidate.amount)
          && typeof candidate.previewToken === "string" && /^[a-f0-9]{64}$/.test(candidate.previewToken)
          && typeof candidate.clientMutationId === "string" && /^[a-f0-9-]{36}$/.test(candidate.clientMutationId)) pending = candidate;
        else clearPending(bucketId, sourceCurrency);
      }
    } catch { clearPending(bucketId, sourceCurrency); }
    if (!navigator.onLine) { setLoading(false); setError("Conectate para revisar la reserva actual."); return; }
    client.bucketPreviewPaymentRelease({ bucketId, sourceCurrency }).then(result => {
      if (!active) return;
      // Fresh authenticated read first. Never restore cached balances or a cached preview.
      setPreview(result); setAmount((pending?.amount ?? result.maxRelease).replace(".", ","));
      if (pending) { request.current = pending; setUncertain(true); }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo revisar la reserva."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bucketId, sourceCurrency, client, attempt]);

  const normalized = amount.trim().replace(",", ".");
  const validAmount = /^\d+(?:\.\d{1,4})?$/.test(normalized) && money(normalized).gt(0) && preview !== null && money(normalized).lte(preview.maxRelease);
  const remaining = preview && validAmount ? money(preview.reserved).minus(money(normalized)).toString() : null;
  const coverageAfter = preview?.coverage !== null && preview?.coverage !== undefined && preview.sourceToCardRate && validAmount
    ? money(preview.coverage).minus(money(normalized).times(money(preview.sourceToCardRate))).toString() : null;
  const locked = busy || uncertain;
  const close = () => { if (!inFlight.current && (!uncertain || retryRejected)) onClose(); };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || !preview || stale || (!uncertain && !validAmount)) return;
    if (!navigator.onLine) { setError("Conectate para confirmar. Este ajuste no se guarda como operación pendiente."); return; }
    inFlight.current = true; setBusy(true); setError(""); setRetryRejected(false);
    const submittingScope = scope.current;
    const payload = request.current ?? { bucketId, sourceCurrency, amount: money(normalized).toString(), previewToken: preview.previewToken, clientMutationId: crypto.randomUUID() };
    request.current = payload;
    try { sessionStorage.setItem(pendingKey(bucketId, sourceCurrency), JSON.stringify({ version: 1, request: payload })); window.dispatchEvent(new Event("buckets:reserve-pending")); } catch { /* In-memory retry remains available. */ }
    try {
      const result = await client.bucketReleasePaymentReserve(payload);
      clearPending(bucketId, sourceCurrency);
      if (!alive.current || scope.current !== submittingScope) return;
      setSaved(result.releasedAmount); setUncertain(false); request.current = null;
      try { onSaved(); } catch { setError("El ajuste se guardó, pero no pudimos actualizar la pantalla. Volvé a cargarla."); }
    } catch (cause) {
      if (!alive.current || scope.current !== submittingScope) return;
      const details = cause as { code?: string; status?: number; data?: { code?: string } };
      const knownRejection = details.code === "CONFLICT" || details.data?.code === "CONFLICT" || [400, 401, 403, 404, 409, 422].includes(details.status ?? 0);
      if (knownRejection && uncertain && details.status !== 409 && details.code !== "CONFLICT" && details.data?.code !== "CONFLICT") {
        // A rejected retry (for example after sign-out) says nothing about the earlier uncertain attempt.
        setRetryRejected(true);
      } else if (knownRejection) { clearPending(bucketId, sourceCurrency); setStale(true); setUncertain(false); request.current = null; }
      else setUncertain(true);
      setError(cause instanceof Error ? cause.message : "No pudimos confirmar el resultado.");
    } finally {
      if (alive.current && scope.current === submittingScope) { inFlight.current = false; setBusy(false); }
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy && (!uncertain || retryRejected)}>
      <DialogHeader><DialogTitle>Ajustar reserva en {sourceCurrency}</DialogTitle><DialogDescription>
        Devolvé el excedente a Para asignar. El dinero sigue en tus cuentas; no se convierte ni se registra otro pago.
      </DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {loading && <p role="status">Revisando deuda y reserva…</p>}
      {saved !== null ? <><p role="status">Liberaste {formatReserveAmount(saved, sourceCurrency)} a Para asignar. La deuda y tus cuentas no cambiaron.</p><Button onClick={onClose}>Cerrar</Button></> : <>
        {!preview && !loading && <Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Reintentar revisión</Button>}
        {preview && <form className="space-y-4" onSubmit={submit}>
          <section aria-label="Vista previa de reserva" className="space-y-2 border-y py-3 text-sm">
            <p>Deuda pendiente: <strong>{formatCurrency(preview.debt, preview.currency)}</strong></p>
            <p>Reserva actual: <strong>{formatReserveAmount(preview.reserved, sourceCurrency)}</strong></p>
            {preview.usesEstimate && preview.fxRateUsdArs !== null && money(preview.fxRateUsdArs).gt(0) && <p>Referencia: 1 USD = {formatCurrency(preview.fxRateUsdArs!, "ARS")}. Si cambia la cotización, podría faltar dinero para cubrir la deuda.</p>}
            {uncertain ? <p>Hay un ajuste pendiente de confirmar: {formatReserveAmount(request.current!.amount, sourceCurrency)}. Recuperá su resultado antes de hacer otro.</p> : preview.status === "missing_fx" ? <p>Falta una cotización de referencia. Configurala antes de liberar una reserva que todavía respalda la deuda.</p>
              : preview.status === "no_excess" ? <p>No hay excedente para liberar sin reducir la cobertura de la deuda.</p>
              : <p>Máximo {preview.usesEstimate ? "estimado " : ""}a liberar: <strong>{formatReserveAmount(preview.maxRelease, sourceCurrency)}</strong></p>}
          </section>
          {(preview.status === "available" || uncertain) && <>
            <div className="space-y-2"><Label htmlFor="payment-reserve-amount">Monto a liberar ({sourceCurrency})</Label>
              <Input id="payment-reserve-amount" value={amount} inputMode="decimal" autoComplete="off" disabled={locked || stale} aria-describedby="reserve-amount-help" onChange={event => { setAmount(event.target.value); request.current = null; }} />
              <p id="reserve-amount-help" className="text-xs text-muted-foreground">Hasta 4 decimales, con coma o punto y sin separador de miles. Podés conservar un margen liberando menos.</p>
              {!uncertain && !validAmount && amount && <p className="text-sm text-destructive">Ingresá un monto mayor a cero y no superior al máximo, con hasta 4 decimales.</p>}
            </div>
            {!uncertain && remaining !== null && <dl className="space-y-2 border-b pb-3 text-sm" aria-label="Resultado del ajuste">
              <div><dt>Reserva después</dt><dd className="font-medium tabular-nums">{formatReserveAmount(remaining, sourceCurrency)}</dd></div>
              <div><dt>Se suma a Para asignar</dt><dd className="font-medium tabular-nums">{formatReserveAmount(money(normalized).toString(), sourceCurrency)}</dd></div>
              {coverageAfter !== null && <div><dt>Cobertura {preview.usesEstimate ? "estimada " : ""}después</dt><dd className="font-medium tabular-nums">{formatCurrency(coverageAfter, preview.currency)}</dd></div>}
              <div><dt>Deuda después</dt><dd>{formatCurrency(preview.debt, preview.currency)} (sin cambios)</dd></div>
            </dl>}
            <p className="text-xs text-muted-foreground">El ajuste queda registrado y no se puede borrar desde el historial.</p>
          </>}
          {uncertain && <p className="text-sm">No sabemos si se guardó. Reintentá esta misma operación para recuperar el resultado sin duplicarla.</p>}
          {retryRejected && <p className="text-sm">Podés cerrar y volver después. Conservaremos esta operación para comprobar su resultado, sin crear otra.</p>}
          {stale && <p className="text-sm">La operación fue rechazada. Revisá los datos actuales antes de confirmar.</p>}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            {stale ? <Button type="button" onClick={() => setAttempt(n => n + 1)}>Revisar de nuevo</Button>
              : (preview.status === "available" || uncertain) && <Button type="submit" disabled={busy || (!uncertain && !validAmount)}>{busy ? "Confirmando…" : uncertain ? "Reintentar la misma operación" : `Liberar ${validAmount ? formatReserveAmount(normalized, sourceCurrency) : sourceCurrency}`}</Button>}
            <Button type="button" variant="outline" disabled={busy || (uncertain && !retryRejected)} onClick={close}>Cancelar</Button>
          </div>
        </form>}
        {!preview && <Button variant="outline" onClick={close}>Cancelar</Button>}
      </>}
    </DialogContent>
  </Dialog>;
}
