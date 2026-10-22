"use client";
import React, { useRef, useState } from "react";
import { money } from "@/lib/money";
import { formatCurrency } from "@/lib/format";

export type CancellationInput = { recoveryId: string; amount: string; reason: string; clientMutationId: string };
export function RecoveryCancellation({ recovery, cancel, onSuccess, disabled = false }: {
  recovery: { id: string; amount: string | { toString(): string }; currency: string };
  cancel: (input: CancellationInput) => Promise<unknown>;
  onSuccess: () => void | Promise<void>;
  disabled?: boolean;
}) {
  const [amount, setAmount] = useState(recovery.amount.toString());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  return <details className="rounded-xl border p-3"><summary>Cancelar sin cobro</summary>
    <p className="my-2 text-sm">Registrá un acuerdo no monetario. Conserva el gasto y reconoce el importe como costo propio en su categoría. No mueve dinero entre cuentas. En tarjeta, sólo reserva fondos existentes de la categoría; puede quedar un faltante o un excedente de cobertura.</p>
    <p className="mb-3 text-sm">Esta cancelación queda registrada y todavía no se puede deshacer desde la app.</p>
    <form className="grid gap-3" onSubmit={async (event) => {
      event.preventDefault();
      if (pending.current || disabled || completed) return;
      pending.current = true; setBusy(true); setError("");
      try {
        const normalized = money(amount).toString();
        const key = `buckets-recovery-cancellation:${JSON.stringify([recovery.id, normalized, reason.trim()])}`;
        const clientMutationId = sessionStorage.getItem(key) ?? crypto.randomUUID();
        sessionStorage.setItem(key, clientMutationId);
        await cancel({ recoveryId: recovery.id, amount: normalized, reason: reason.trim(), clientMutationId });
        setCompleted(true);
        try { sessionStorage.removeItem(key); } catch { /* The server confirmed; never submit again. */ }
        await onSuccess();
      } catch (error) { setError(error instanceof Error ? error.message : "No se pudo confirmar la cancelación."); }
      finally { pending.current = false; setBusy(false); }
    }}>
      <label>Importe a cancelar ({recovery.currency})<input className="min-h-11 w-full rounded-xl border bg-background px-3" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>Motivo del acuerdo sin cobro<input className="min-h-11 w-full rounded-xl border bg-background px-3" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <p className="text-sm">Pendiente: {formatCurrency(recovery.amount.toString(), recovery.currency)}</p>
      {completed && <p role="status">Cancelación sin cobro confirmada.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="min-h-11 rounded-xl border px-3" disabled={disabled || busy || completed || !reason.trim() || !amount} type="submit">{busy ? "Cancelando…" : "Confirmar cancelación sin cobro"}</button>
    </form>
  </details>;
}
