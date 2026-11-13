import { ReverseCardPayment, type CardPaymentClient } from "@/features/movements/card-payment";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { formatCurrency } from "@/lib/format";
import { FxRepairDialog, type FxRepairClient } from "@/features/movements/fx-repair";
import { PaymentCorrectionDialog, type PaymentCorrectionClient } from "@/features/movements/payment-correction";

type RecentClient = Pick<FeatureClient, "history" | "movementDelete"> & Partial<FxRepairClient & PaymentCorrectionClient & CardPaymentClient>;
type RecentMovement = Awaited<ReturnType<FeatureClient["history"]>>["rows"][number];

const movementLabels: Record<string, string> = {
  income: "Ingreso",
  expense: "Gasto",
  adjustment: "Ajuste de saldo",
  transfer: "Transferencia",
  exchange: "Cambio de moneda",
  bucket_exchange: "Conversión de bucket",
  bucket_transfer: "Transferencia de bucket",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
  contact_expense: "Gasto de contacto",
};

/** The register surface intentionally offers deletion only for the latest 50 movements. */
export function NativeRecentMovements({ client }: { client: RecentClient }) {
  const [rows, setRows] = useState<RecentMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [repairId, setRepairId] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  const clientGeneration = useRef(0);
  const currentClient = useRef(client);
  currentClient.current = client;

  const load = useCallback(async () => {
    if (currentClient.current !== client) return;
    const generation = ++requestGeneration.current;
    setLoadError(null);
    setLoading(true);
    try {
      const result = await client.history({ page: 0 });
      if (currentClient.current === client && requestGeneration.current === generation) setRows(result.rows);
    } catch (error) {
      if (currentClient.current === client && requestGeneration.current === generation) {
        setLoadError(error instanceof Error ? error.message : "No se pudieron cargar los movimientos recientes.");
      }
    } finally {
      if (currentClient.current === client && requestGeneration.current === generation) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    clientGeneration.current += 1;
    requestGeneration.current += 1;
    setRows([]);
    setLoadError(null);
    setActionError(null);
    setBusyId(null);
    setLoading(true);
    void load();
    return () => { requestGeneration.current += 1; };
  }, [load]);

  const remove = async (id: string) => {
    const clientGenerationAtStart = clientGeneration.current;
    const requestClient = client;
    setBusyId(id);
    setActionError(null);
    try {
      await client.movementDelete({ id });
      if (currentClient.current !== requestClient || clientGeneration.current !== clientGenerationAtStart) return;
      await load();
    } catch (error) {
      if (currentClient.current === requestClient && clientGeneration.current === clientGenerationAtStart) {
        setActionError(error instanceof Error ? error.message : "No se pudo borrar el movimiento.");
      }
    } finally {
      if (currentClient.current === requestClient && clientGeneration.current === clientGenerationAtStart) setBusyId(null);
    }
  };

  return (
    <section className="space-y-3" aria-label="Movimientos recientes">
      {paymentId && client.paymentCorrectionOptions && client.paymentCorrectionPreview && client.paymentCorrectionApply && <PaymentCorrectionDialog movementId={paymentId} client={client as RecentClient & PaymentCorrectionClient} onClose={() => setPaymentId(null)} onSaved={() => { void load(); }} />}
      {repairId && client.exchangeAllocationPreview && client.exchangeAllocationApply && client.exchangeAllocationReverse && <FxRepairDialog exchangeId={repairId} client={client as RecentClient & FxRepairClient} onClose={() => setRepairId(null)} onSaved={() => { void load(); }} />}
      <h2 className="text-lg font-semibold">Movimientos recientes</h2>
      {loading && <p role="status">Cargando movimientos recientes…</p>}
      {loadError && <div role="alert" className="space-y-2"><p>{loadError}</p><button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setLoading(true); void load(); }}>Reintentar</button></div>}
      {actionError && <p role="alert">{actionError}</p>}
      {!loading && !loadError && rows.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay movimientos recientes.</p>}
      {rows.map((row) => {
        const description = row.description || movementLabels[row.type] || row.type;
        const amount = row.ownAmount ?? row.amountFrom ?? row.amountTo;
        const currency = row.ownCurrency ?? row.currencyFrom ?? row.currencyTo;
        return (
          <article key={row.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-3">
            <div className="min-w-0">
              <p className="font-medium">{description}</p>
              <p className="text-sm text-muted-foreground">{movementLabels[row.type] || row.type} · {new Date(row.occurredAt).toLocaleDateString("es-AR")}</p>
              {row.accountFrom && <p className="text-xs text-muted-foreground">{row.accountFrom}</p>}
            </div>
            {amount && currency && <p className="shrink-0 font-semibold tabular-nums">{formatCurrency(amount, currency)}</p>}
            {row.source === "card_payment" && row.type === "credit_payment" && client.cardPaymentReverse ? <ReverseCardPayment movementId={row.id} client={{ cardPaymentReverse: client.cardPaymentReverse }} onSaved={() => { void load(); }} /> : row.source.startsWith("card_payment") ? <span className="text-xs text-muted-foreground">Ajuste auditado del pago</span> : row.source === "payment_reserve_release" ? <span className="text-xs text-muted-foreground">Ajuste de reserva auditado · sin deshacer</span> : row.source === "recovery_cancellation" ? <span className="text-xs text-muted-foreground">Cancelación auditada · sin deshacer</span> : <button type="button" className="min-h-11 shrink-0 rounded-xl border px-3" aria-label={`Borrar ${description}`} disabled={busyId !== null} onClick={() => void remove(row.id)}>{busyId === row.id ? "Borrando…" : "Borrar"}</button>}
            {row.type === "exchange" && client.exchangeAllocationPreview && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => setRepairId(row.id)}>Convertir asignaciones</button>}
            {row.type === "expense" && client.paymentCorrectionPreview && <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => setPaymentId(row.id)}>Corregir pago a tarjeta</button>}
          </article>
        );
      })}
    </section>
  );
}
