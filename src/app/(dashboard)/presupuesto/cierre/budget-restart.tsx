"use client";

import { useState } from "react";
import { formatNativeCurrency } from "@/lib/format-native-currency";
import { api } from "@/trpc/react";

type Protection = { protectedAccountIds: string[]; protectedBuckets: { bucketId: string; backingAccountId?: string }[] };

export function BudgetRestart({ protection }: { protection: Protection }) {
  const utils = api.useUtils();
  const quote = api.overview.quoteBudgetResetNow.useMutation();
  const apply = api.overview.confirmBudgetResetNow.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.overview.invalidate(), utils.bucket.invalidate()]);
    },
  });
  const [approved, setApproved] = useState(false);
  const data = quote.data;
  const current = data && JSON.stringify(quote.variables) === JSON.stringify(protection);
  const valid = current && Boolean(data?.revision) && !apply.data;
  const fmt = (value: string | null) => value === null ? "Sin estimar" : formatNativeCurrency(value, data?.before.currency ?? "ARS");
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Reinicio del presupuesto">
      <h2 className="font-semibold">Reiniciar sobres desde hoy</h2>
      <p className="text-sm text-muted-foreground">
        Marcá arriba los ahorros e inversiones que querés proteger. El reinicio devuelve sobrantes, conserva el respaldo de las cuotas y no borra gastos ni cierra meses anteriores. En los sobres reiniciados, los ajustes a gastos previos se registran con fecha posterior al reinicio.
      </p>
      <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm" disabled={quote.isPending || apply.isPending}
        onClick={() => { setApproved(false); apply.reset(); quote.mutate(protection); }}>
        {quote.isPending ? "Calculando…" : "Ver cómo quedaría"}
      </button>
      {quote.isError && <p role="alert">No se pudo calcular el reinicio. Revisá las protecciones seleccionadas.</p>}
      {current && data && (
        <div className="space-y-2 text-sm">
          <p>Para asignar ahora: <strong>{fmt(data.before.close.toAssignBefore)}</strong></p>
          {"after" in data && <p>Para asignar con el reinicio: <strong>{fmt(data.after.close.toAssignBefore)}</strong></p>}
          {"details" in data && data.details.length > 0 && (
            <>
              <details open className="rounded border border-border px-3 py-2">
                <summary className="cursor-pointer">Sobres que cambian</summary>
                <ul className="mt-2 space-y-2">
                  {data.details.map(row => (
                    <li key={row.bucketId}>
                      <strong>{row.name}</strong>: {formatNativeCurrency(row.balanceBefore, row.currency)}
                      {" → "}{formatNativeCurrency(row.balanceAfter, row.currency)}
                      <div className="text-xs text-muted-foreground">
                        Ajuste: {row.nativeAdjustments.map(item => formatNativeCurrency(item.amount, item.currency)).join(" · ")}
                        {Object.keys(row.keptForInstallments).length > 0 && (
                          <> · Reservado para cuotas: {Object.entries(row.keptForInstallments).map(([currency, amount]) =>
                            formatNativeCurrency(amount, currency)).join(" · ")}</>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
              <details className="rounded border border-border px-3 py-2">
                <summary className="cursor-pointer">Control: efectivo sin asignar por moneda</summary>
                <ul className="mt-2 space-y-1">
                  {data.nativeCash.before.map(row => (
                    <li key={row.currency}>{formatNativeCurrency(row.amount, row.currency)}
                      {" → "}{formatNativeCurrency(data.nativeCash.after.find(item => item.currency === row.currency)?.amount ?? "0", row.currency)}</li>
                  ))}
                </ul>
              </details>
            </>
          )}
          {data.alreadyAppliedAt ? <p>Ya hay un reinicio guardado para este mes.</p>
            : data.status !== "READY_FOR_REVIEW" ? <p role="alert">El presupuesto necesita revisión. No se puede aplicar este reinicio.</p>
            : !data.revision ? <p>No hay saldos para ajustar.</p> : null}
        </div>
      )}
      {valid && data?.revision && (
        <div className="space-y-2">
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={approved} disabled={apply.isPending}
              onChange={event => setApproved(event.currentTarget.checked)} />
            Confirmo los importes de esta vista previa.
          </label>
          <button type="button" className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
            disabled={!approved || apply.isPending || apply.isError}
            onClick={() => {
              if (!data.revision || !approved) return;
              apply.mutate({ protection, quotedAt: data.quotedAt, revision: data.revision, confirm: true });
            }}>
            {apply.isPending ? "Guardando…" : "Aplicar reinicio"}
          </button>
        </div>
      )}
      {apply.isError && <p role="alert">No pude confirmar el reinicio. Volvé a consultar la vista previa para verificar si se guardó o si cambió el presupuesto.</p>}
      {apply.data && <p role="status">Reinicio guardado. Las cuentas y las cuotas no cambiaron.</p>}
    </section>
  );
}
