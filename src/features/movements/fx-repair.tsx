"use client";
import React, { useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { fxSelectionSchema, type FxSelection } from "@/lib/fx-allocation";
import { FxSelectionEditor } from "./fx-selection";

export type FxRepairClient = Pick<FeatureClient, "exchangeAllocationPreview" | "exchangeAllocationApply" | "exchangeAllocationReverse">;
type Preview = Awaited<ReturnType<FxRepairClient["exchangeAllocationPreview"]>>;

export function FxRepairDialog({ exchangeId, client, onClose, onSaved }: { exchangeId: string; client: FxRepairClient; onClose: () => void; onSaved?: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selections, setSelections] = useState<FxSelection[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [reviewed, setReviewed] = useState("");
  const [reverseId, setReverseId] = useState<string | null>(null);
  const identity = useRef<{ signature: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const signature = JSON.stringify({ exchangeId, selections });
  const valid = selections.every(row => fxSelectionSchema.safeParse(row).success);
  useEffect(() => {
    let active = true;
    setReviewed("");
    if (!valid) return;
    const timer = setTimeout(() => {
      client.exchangeAllocationPreview({ exchangeId, selections }).then(data => {
        if (active) { setPreview(data); setReviewed(signature); setError(""); }
      }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo preparar la vista previa."); });
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [client, exchangeId, selections, signature, valid, reload]);

  async function save(reverse?: string) {
    if (inFlight.current) return;
    if (!navigator.onLine) { setError("Conectate para validar los saldos actuales. No se enviará otra transferencia."); return; }
    inFlight.current = true; setBusy(true); setError("");
    try {
      if (reverse) await client.exchangeAllocationReverse({ receiptId: reverse });
      else {
        if (reviewed !== signature || !selections.length) throw new Error("Esperá la vista previa actualizada antes de confirmar.");
        if (identity.current?.signature !== signature) identity.current = { signature, id: crypto.randomUUID() };
        await client.exchangeAllocationApply({ exchangeId, selections, requestId: identity.current.id });
      }
      setSelections([]); setReverseId(null); setReload(value => value + 1); onSaved?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo confirmar. Podés reintentar con la misma selección."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>Convertir asignaciones del cambio</DialogTitle><DialogDescription>La transferencia ya está registrada. Esta operación solo reclasifica presupuesto; no vuelve a mover dinero entre cuentas.</DialogDescription></DialogHeader>
    {!preview && !error && <p role="status">Preparando saldos actuales…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!preview && error && <Button variant="outline" onClick={() => setReload(value => value + 1)}>Reintentar carga</Button>}
    {preview && <><FxSelectionEditor exchange={preview.exchange} buckets={preview.buckets} selections={selections} onChange={rows => { setSelections(rows); setReviewed(""); }} toAssign={preview.toAssign} cashAlreadyMoved readOnly={busy} />
      <p className="text-xs text-muted-foreground">Los saldos se validan otra vez al confirmar. Para este cambio quedan {preview.plan.remainingFrom} {preview.exchange.currencyFrom} sin convertir en asignaciones.</p>
      <Button disabled={busy || !selections.length || reviewed !== signature} onClick={() => void save()}>{busy ? "Confirmando…" : "Confirmar solo asignaciones"}</Button>
      {preview.receipts.length > 0 && <section className="space-y-2 border-t pt-3" aria-label="Conversiones registradas"><h3 className="font-medium">Historial de asignaciones</h3>{preview.receipts.map(receipt => <div key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"><span>{new Date(receipt.createdAt).toLocaleString("es-AR")} · {receipt.reversedAt ? "Revertida" : "Confirmada"}</span>{!receipt.reversedAt && (reverseId === receipt.id ? <><span>Se restaurarán los slices, sin mover efectivo.</span><Button disabled={busy} variant="outline" onClick={() => void save(receipt.id)}>Confirmar reversión</Button><Button disabled={busy} variant="ghost" onClick={() => setReverseId(null)}>Cancelar</Button></> : <Button disabled={busy} variant="outline" onClick={() => setReverseId(receipt.id)}>Revertir conversión</Button>)}</div>)}</section>}
    </>}
  </DialogContent></Dialog>;
}
