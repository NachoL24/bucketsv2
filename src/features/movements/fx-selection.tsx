"use client";
import React from "react";
import { money } from "@/lib/money";
import { planFxAllocation, type FxBucket, type FxSelection } from "@/lib/fx-allocation";
import { formatCurrency } from "@/lib/format";

export function FxSelectionEditor({ exchange, buckets, selections, onChange, toAssign = [], cashAlreadyMoved = false, readOnly = false }: {
  exchange: { currencyFrom: string; currencyTo: string; amountFrom: string; amountTo: string; usedFrom?: string; usedTo?: string };
  buckets: FxBucket[]; selections: FxSelection[]; onChange: (rows: FxSelection[]) => void;
  toAssign?: { currency: string; amount: string }[]; cashAlreadyMoved?: boolean; readOnly?: boolean;
}) {
  const sources = buckets.filter(b => money(b.currency === exchange.currencyFrom ? b.firm : b.reserves?.[exchange.currencyFrom] ?? "0").gt(0));
  const destinations = buckets.filter(b => b.currency === exchange.currencyTo);
  let plan: ReturnType<typeof planFxAllocation> | undefined, error: string | undefined;
  try { plan = planFxAllocation({ ...exchange, buckets, selections }); } catch (cause) { error = cause instanceof Error ? cause.message : "Selección inválida."; }
  const free = money(toAssign.find(r => r.currency === exchange.currencyFrom)?.amount ?? "0");
  const needed = cashAlreadyMoved ? money(0).minus(free) : money(exchange.amountFrom).minus(free);
  const proposed = needed.clamp(0, money(exchange.amountFrom).minus(exchange.usedFrom ?? "0"));
  const update = (index: number, patch: Partial<FxSelection>) => onChange(selections.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <fieldset disabled={readOnly} className="min-w-0 space-y-3 rounded-xl border border-border bg-background/30 p-3">
    <legend className="px-1 text-sm font-semibold">Asignaciones del cambio</legend>
    <p className="text-sm text-muted-foreground">Propuesta: usar primero el dinero libre. {formatCurrency(proposed.toString(), exchange.currencyFrom)} requieren elegir sobres. No se convierte ninguno automáticamente.</p>
    <p className="text-xs text-muted-foreground">Usamos el importe neto recibido. Las comisiones registradas aparte siguen siendo gastos separados.</p>
    {selections.map((row, index) => <div key={index} className="grid min-w-0 gap-2 rounded-xl border p-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm">Slice de origen<select aria-label={`Slice de origen ${index + 1}`} className="mt-1 min-h-11 w-full min-w-0 rounded-xl border bg-background p-2" value={row.bucketFromId} onChange={e => {
        const source = buckets.find(b => b.id === e.target.value);
        update(index, { bucketFromId: e.target.value, bucketToId: source?.currency === exchange.currencyTo ? source.id : "" });
      }}><option value="">Elegir sobre</option>{sources.map(b => <option key={b.id} value={b.id}>{b.name} · {b.currency === exchange.currencyFrom ? "firme" : "reserva"} {exchange.currencyFrom}{b.isPaymentBucket ? " · tarjeta" : ""}</option>)}</select></label>
      <label className="min-w-0 text-sm">Sobre destino<select aria-label={`Sobre destino ${index + 1}`} className="mt-1 min-h-11 w-full min-w-0 rounded-xl border bg-background p-2" value={row.bucketToId} onChange={e => update(index, { bucketToId: e.target.value })}><option value="">Elegir destino</option>{destinations.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label className="text-sm">Importe ({exchange.currencyFrom})<input aria-label={`Importe a convertir ${index + 1}`} inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl border bg-background p-2" value={row.amountFrom} onChange={e => update(index, { amountFrom: e.target.value })} /></label>
      <div className="flex items-end justify-between gap-2"><span className="text-sm tabular-nums">{plan?.rows[index] ? formatCurrency(plan.rows[index].amountTo, exchange.currencyTo) : "—"}</span><button type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => onChange(selections.filter((_, i) => i !== index))}>Quitar {index + 1}</button></div>
    </div>)}
    <button type="button" className="min-h-11 rounded-xl border px-3 text-sm" disabled={selections.length >= 50 || !sources.length} onClick={() => onChange([...selections, { bucketFromId: "", bucketToId: "", amountFrom: "" }])}>Elegir otro slice</button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {plan && <div className="space-y-1 border-t pt-3 text-sm" aria-live="polite"><p className="font-medium">Para asignar después</p>{toAssign.map(row => {
      const change = row.currency === exchange.currencyFrom ? money(plan.selectedFrom).minus(cashAlreadyMoved ? 0 : exchange.amountFrom) : money(cashAlreadyMoved ? 0 : exchange.amountTo).minus(plan.selectedTo);
      const after = money(row.amount).plus(change);
      return <p key={row.currency} className={after.lt(0) ? "text-destructive" : "tabular-nums"}>{formatCurrency(after.toString(), row.currency)}{after.lt(0) ? " · faltan asignaciones por convertir" : ""}</p>;
    })}<p className="text-xs text-muted-foreground">{cashAlreadyMoved ? "Las cuentas no cambian; solo se reclasifica presupuesto." : "Solo la transferencia mueve efectivo; las selecciones distribuyen su presupuesto."}</p></div>}
  </fieldset>;
}
