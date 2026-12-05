"use client";

import { useState } from "react";
import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { contactOffsetAmountPattern } from "@/server/features/contact-offset-contract";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Currency = "ARS" | "USD";
type Agreement = { contactId: string; currency: Currency; amount: string; payableMovementIds: string[] };
type Entry = { id: string; currency: Currency; sourceMovementId: string | null; amount: string; description: string | null; canSelectForBudgetOffset: boolean };

export function ContactBudgetOffsetPanel({ id, entries }: { id: string; entries: Entry[] }) {
  const utils = api.useUtils();
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [amount, setAmount] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Agreement>();
  const [cancelId, setCancelId] = useState<string>();
  const agreements = api.overview.listContactBudgetOffsets.useQuery();
  const active = agreements.data?.filter((saved) => saved.input.contactId === id) ?? [];
  const preview = api.overview.previewContactBudgetOffset.useQuery(review ?? { contactId: id, currency, amount: "1", payableMovementIds: [] },
    { enabled: !!review, refetchOnWindowFocus: false, staleTime: 0 });
  const syncBudget = async () => {
    setReview(undefined);
    setCancelId(undefined);
    await Promise.all([
      utils.overview.listContactBudgetOffsets.invalidate(), utils.overview.getSpendableBudget.invalidate(), utils.overview.previewBudgetClose.invalidate(),
    ]);
  };
  const confirm = api.overview.confirmContactBudgetOffset.useMutation({ onSuccess: syncBudget });
  const cancel = api.overview.cancelContactBudgetOffset.useMutation({ onSuccess: syncBudget });
  const candidates = entries.filter((entry) => entry.currency === currency && entry.canSelectForBudgetOffset && entry.sourceMovementId);
  const resetPreview = () => { setReview(undefined); confirm.reset(); };
  const reviewed = review && preview.data && !preview.isFetching ? preview.data : null;
  const normalized = amount.trim().replace(",", ".");
  const validAmount = new RegExp(contactOffsetAmountPattern).test(normalized);
  return <Card><CardContent className="space-y-3 pt-5">
    <h2 className="font-medium">Compensación para el presupuesto</h2>
    <p className="text-sm text-muted-foreground">Seleccioná gastos que acordaron descontar de lo que te debe este contacto. Guardar el acuerdo solo reduce la plata reservada: no registra un pago ni cambia la deuda.</p>
    {agreements.isError && <p role="alert">No se pudieron consultar los acuerdos guardados.</p>}
    {active.map((saved) => <div key={saved.id} className="space-y-2 rounded-md border p-3">
      <p>Acuerdo en {saved.input.currency}: {formatCurrency(saved.input.amount, saved.input.currency)}. {saved.preview?.released && saved.status === "active" ? `Libera ${formatCurrency(saved.preview.released, saved.input.currency)} de la reserva.` : "No libera fondos actualmente."}</p>
      {cancelId === saved.id ? <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => cancel.mutate({ agreementId: saved.id })} disabled={cancel.isPending}>Confirmar cancelación</Button>
        <Button type="button" variant="outline" onClick={() => setCancelId(undefined)}>Conservar acuerdo</Button>
      </div> : <Button type="button" variant="outline" onClick={() => { cancel.reset(); setCancelId(saved.id); }}>Cancelar acuerdo</Button>}
    </div>)}
    {cancel.error && <p role="alert">{cancel.error.message}</p>}
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (!validAmount || !selected.length || selected.length > 30) return;
      confirm.reset();
      const next = { contactId: id, currency, amount: normalized, payableMovementIds: selected };
      if (review && JSON.stringify(review) === JSON.stringify(next)) void preview.refetch();
      else setReview(next);
    }}>
      <label className="block space-y-1"><span className="text-sm">Moneda de la compensación</span>
        <select className="block rounded-md border bg-background p-2" value={currency} onChange={(event) => {
          setCurrency(event.target.value as Currency); setSelected([]); resetPreview();
        }}><option value="ARS">ARS</option><option value="USD">USD</option></select>
      </label>
      <fieldset className="max-h-52 space-y-1 overflow-auto">
        <legend className="text-sm font-medium">Gastos pagados por el contacto</legend>
        {candidates.length === 0 && <p className="text-sm text-muted-foreground">No hay gastos seleccionables en esta moneda.</p>}
        {candidates.map((entry) => {
          const movementId = entry.sourceMovementId!;
          const checked = selected.includes(movementId);
          return <label key={entry.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={checked} disabled={!checked && selected.length >= 30} onChange={() => {
              setSelected((previous) => checked ? previous.filter((value) => value !== movementId) : [...previous, movementId]);
              resetPreview();
            }} />
            <span>{entry.description || "Gasto"} · {formatCurrency(entry.amount.replace("-", ""), currency)}</span>
          </label>;
        })}
      </fieldset>
      <label className="block space-y-1"><span className="text-sm">Importe acordado</span>
        <Input inputMode="decimal" value={amount} onChange={(event) => { setAmount(event.target.value); resetPreview(); }} />
      </label>
      <Button type="submit" variant="outline" disabled={!validAmount || !selected.length || (!!review && preview.isFetching) || confirm.isPending}>Ver cuánto se libera</Button>
    </form>
    {review && preview.error && <p role="alert">{preview.error.message}</p>}
    {reviewed && <div className="space-y-2 rounded-md border p-3">
      <p>Tu parte pendiente después de compensar: {formatCurrency(reviewed.payableAfter, reviewed.currency)}.</p>
      <p>Queda a cobrar: {formatCurrency(reviewed.creditAfter, reviewed.currency)}.</p>
      <p>Se libera de la reserva: <strong>{formatCurrency(reviewed.released, reviewed.currency)}</strong></p>
      {reviewed.activeAgreementId ? <p>Ya hay un acuerdo en esta moneda. Cancelalo si querés reemplazarlo.</p> :
        !reviewed.canConfirm ? <p>Con estas partidas no hay fondos para liberar.</p> :
        <Button type="button" disabled={confirm.isPending || confirm.isError} onClick={() => confirm.mutate({
          agreement: reviewed.input, previewToken: reviewed.previewToken,
        })}>Guardar el acuerdo revisado</Button>}
    </div>}
    {confirm.error && <p role="alert">{confirm.error.message} Volvé a pedir una vista previa.</p>}
  </CardContent></Card>;
}
