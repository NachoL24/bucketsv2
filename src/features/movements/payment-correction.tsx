"use client";
import React, { useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format";

export type PaymentCorrectionClient = Pick<FeatureClient, "paymentCorrectionOptions" | "paymentCorrectionPreview" | "paymentCorrectionApply">;
type Preview = Awaited<ReturnType<PaymentCorrectionClient["paymentCorrectionPreview"]>>;
export function PaymentCorrectionDialog({ movementId, client, onClose, onSaved }: {
  movementId: string; client: PaymentCorrectionClient; onClose: () => void; onSaved: () => void;
}) {
  const [cards, setCards] = useState<Awaited<ReturnType<PaymentCorrectionClient["paymentCorrectionOptions"]>>["cards"]>([]);
  const [cardId, setCardId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState("");
  const inFlight = useRef(false);
  const identity = useRef<{ signature: string; id: string } | null>(null);
  useEffect(() => {
    let active = true;
    client.paymentCorrectionOptions({ movementId }).then(r => { if (active) setCards(r.cards); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [client, movementId]);
  async function review() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setPreview(null);
    try { setPreview(await client.paymentCorrectionPreview({ movementId, cardId })); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo preparar la corrección."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function save() {
    if (inFlight.current || !preview || !reason.trim()) return;
    if (!navigator.onLine) { setError("Conectate para validar la corrección. No se guardará una operación pendiente."); return; }
    inFlight.current = true; setBusy(true); setError("");
    const request = { movementId, cardId, snapshot: preview.snapshot, reason: reason.trim() };
    const signature = JSON.stringify(request);
    if (identity.current?.signature !== signature) identity.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await client.paymentCorrectionApply({ ...request, clientMutationId: identity.current.id });
      setReceipt(result.id); onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo confirmar. Reintentá sin cambiar los datos."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const money = (value: string) => formatCurrency(value, preview?.currency ?? "ARS");
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>Corregir pago a tarjeta</DialogTitle><DialogDescription>
        Conserva el gasto original, su parte propia y los cobros compartidos. Corrige el registro contable; no hace una transferencia bancaria.
      </DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {receipt ? <><p role="status">Corrección registrada. Referencia: {receipt}</p><Button onClick={onClose}>Cerrar</Button></> : <>
        <label>Tarjeta correcta<select className="mt-1 w-full rounded border p-2" value={cardId} disabled={busy} onChange={e => { setCardId(e.target.value); setPreview(null); }}>
          <option value="">Elegí tarjeta</option>{cards.map(c => <option key={c.id} value={c.id}>{c.name} · {c.currency}</option>)}
        </select></label>
        <Button variant="outline" disabled={busy || !cardId} onClick={() => void review()}>Revisar corrección</Button>
        {preview && <section aria-label="Vista previa de corrección" className="space-y-2 rounded border p-3 text-sm">
          <p>{preview.description} · total {money(preview.total)} · parte propia {money(preview.ownAmount)}</p>
          <p>{preview.bank.name}: {money(preview.bank.before)} → {money(preview.bank.after)}</p>
          <p>Deuda {preview.card.name}: {money(preview.card.before)} → {money(preview.card.after)}</p>
          <p>Reserva por fondos propios: {money(preview.ownCoverage)}. Reserva de cobros ya recibidos: {money(preview.receiptCoverage)}.</p>
          <p>Cobros conservados: {money(preview.cashAlreadyReceived)}. No se vuelven a registrar.</p>
          <p>Cobertura total de la tarjeta: {money(preview.coverageAfter)}. Faltante: {money(preview.remainingGap)}.</p>
          <p>La categoría conserva su consumo y los fondos mantienen su moneda de origen. Esta corrección no tiene deshacer automático.</p>
        </section>}
        <label>Motivo de la corrección<input className="mt-1 w-full rounded border p-2" maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2"><Button disabled={busy || !preview || !reason.trim()} onClick={() => void save()}>{busy ? "Validando…" : "Confirmar corrección de pago"}</Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>Cancelar</Button></div>
      </>}
    </DialogContent>
  </Dialog>;
}
