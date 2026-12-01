"use client";
import React, { useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format";
import { fxSelectionSchema, type FxSelection } from "@/lib/fx-allocation";
import { FxSelectionEditor } from "./fx-selection";

export type FxRepairClient = Pick<FeatureClient, "exchangeAllocationPreview" | "exchangeAllocationApply" | "exchangeAllocationReverse">;
type Preview = Awaited<ReturnType<FxRepairClient["exchangeAllocationPreview"]>>;

export function FxRepairDialog({ exchangeId, client, onClose, onSaved }: { exchangeId: string; client: FxRepairClient; onClose: () => void; onSaved?: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [budgetMonth, setBudgetMonth] = useState("");
  const [selections, setSelections] = useState<FxSelection[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [reviewed, setReviewed] = useState("");
  const [reverseId, setReverseId] = useState<string | null>(null);
  const identity = useRef<{ signature: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const selectedMonth = budgetMonth || preview?.currentMonth;
  const signature = JSON.stringify({ exchangeId, selections, budgetMonth: selectedMonth });
  const valid = selections.every(row => fxSelectionSchema.safeParse(row).success);
  useEffect(() => {
    let active = true;
    setReviewed("");
    if (!valid) return;
    const timer = setTimeout(() => {
      client.exchangeAllocationPreview({ exchangeId, selections, budgetMonth: selectedMonth }).then(data => {
        if (active) { setPreview(data); setReviewed(signature); setError(""); }
      }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo preparar la vista previa."); });
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [client, exchangeId, selections, selectedMonth, signature, valid, reload]);

  async function save(reverse?: string) {
    if (inFlight.current) return;
    if (!navigator.onLine) { setError("Conectate para validar los saldos actuales. No se enviará otra transferencia."); return; }
    inFlight.current = true; setBusy(true); setError("");
    try {
      if (reverse) await client.exchangeAllocationReverse({ receiptId: reverse });
      else {
        if (reviewed !== signature || !selections.length || !preview?.previewToken || !selectedMonth) throw new Error("Esperá la vista previa actualizada antes de confirmar.");
        if (identity.current?.signature !== signature) identity.current = { signature, id: crypto.randomUUID() };
        await client.exchangeAllocationApply({ exchangeId, selections, requestId: identity.current.id, budgetMonth: selectedMonth, previewToken: preview.previewToken });
      }
      setSelections([]); setReverseId(null); setReload(value => value + 1); onSaved?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo confirmar. Podés reintentar con la misma selección."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>Convertir asignaciones del cambio</DialogTitle><DialogDescription>La transferencia ya está registrada. Esta operación solo reclasifica presupuesto; no vuelve a mover dinero entre cuentas.</DialogDescription></DialogHeader>
    {!preview && !error && <p role="status">Preparando saldos actuales…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!preview && error && <Button variant="outline" onClick={() => setReload(value => value + 1)}>Reintentar carga</Button>}
    {preview && <>
      <label className="grid gap-1 text-sm font-medium">
        Mes de la asignación
        <input type="month" className="rounded-md border bg-background p-2" value={selectedMonth ?? ""} min={preview.exchangeMonth} max={preview.currentMonth} disabled={busy}
          onChange={event => { setBudgetMonth(event.target.value); setReviewed(""); }} />
      </label>
      {selectedMonth && selectedMonth < preview.currentMonth && <p className="text-xs text-muted-foreground">Se registra al cierre del mes elegido. El cambio de saldos de los sobres se arrastra a los meses siguientes.</p>}
      <FxSelectionEditor exchange={preview.exchange} buckets={preview.buckets} selections={selections} onChange={rows => { setSelections(rows); setReviewed(""); }} toAssign={preview.toAssign} cashAlreadyMoved readOnly={busy} />
      <p className="text-xs text-muted-foreground">Los saldos se validan otra vez al confirmar. Para este cambio quedan {preview.plan.remainingFrom} {preview.exchange.currencyFrom} sin convertir en asignaciones.</p>
      {reviewed === signature && !!preview.monthImpact.length && <section className="space-y-2 text-sm" aria-label="Impacto por mes">
        <h3 className="font-medium">Saldos de los sobres por mes (antes → después)</h3>
        {preview.monthImpact.map(period => <div key={period.month} className="rounded-md border p-2">
          <h4 className="font-medium">{period.month}</h4>
          {period.buckets.map(bucket => <div key={bucket.id}>{bucket.name}
            <ul>{bucket.slices.map(slice => <li key={slice.currency}>{formatCurrency(slice.before, slice.currency)} → {formatCurrency(slice.after, slice.currency)}</li>)}</ul>
          </div>)}
        </div>)}
      </section>}
      <Button disabled={busy || !selections.length || reviewed !== signature || !preview.previewToken} onClick={() => void save()}>{busy ? "Confirmando…" : "Confirmar solo asignaciones"}</Button>
      {preview.receipts.length > 0 && <section className="space-y-2 border-t pt-3" aria-label="Conversiones registradas"><h3 className="font-medium">Historial de asignaciones</h3>{preview.receipts.map(receipt => <div key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"><span>{new Date(receipt.createdAt).toLocaleString("es-AR")}{receipt.budgetMonth && ` · Imputada a ${receipt.budgetMonth}`} · {receipt.reversedAt ? "Revertida" : "Confirmada"}</span>{!receipt.reversedAt && (reverseId === receipt.id ? <><span>Se restaurarán los slices, sin mover efectivo.</span><Button disabled={busy} variant="outline" onClick={() => void save(receipt.id)}>Confirmar reversión</Button><Button disabled={busy} variant="ghost" onClick={() => setReverseId(null)}>Cancelar</Button></> : <Button disabled={busy} variant="outline" onClick={() => setReverseId(receipt.id)}>Revertir conversión</Button>)}</div>)}</section>}
    </>}
  </DialogContent></Dialog>;
}
