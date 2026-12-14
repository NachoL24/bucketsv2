"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryState } from "@/features/shared/query-state";
import { formatCurrency } from "@/lib/format";
import type { AppRouter } from "@/server/trpc/router";
import { api } from "@/trpc/react";

type Asset = inferRouterOutputs<AppRouter>["wealth"]["get"]["assets"][number];
type Currency = Asset["currency"];
type DebtKind = Asset["debtKind"];
const choiceClass = "min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const moneyPattern = "[0-9]{1,14}([.,][0-9]{1,4})?";
const dateText = (iso: string) => iso.split("-").reverse().join("/");
const standardAmount = (raw: string) => raw.trim().replace(",", ".");

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="grid min-w-0 gap-1"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

function AssetForm({ asset, onClose }: { asset?: Asset; onClose: () => void }) {
  const utils = api.useUtils();
  const [currency, setCurrency] = useState<Currency>(asset?.currency ?? "ARS");
  const [debtKind, setDebtKind] = useState<DebtKind>(asset?.debtKind ?? "none");
  const done = async () => { await utils.wealth.get.invalidate(); onClose(); };
  const create = api.wealth.create.useMutation({ onSuccess: done });
  const update = api.wealth.update.useMutation({ onSuccess: done });
  const pending = create.isPending || update.isPending;
  const error = create.error ?? update.error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "");
    const data = {
      name: field("name").trim(), currency, valuedOn: field("valuedOn"),
      resaleValue: standardAmount(field("resaleValue")), note: field("note").trim(),
    };
    const input = debtKind === "external" ? {
      ...data, debtKind, debtAmount: standardAmount(field("debtAmount")), debtAsOf: field("debtAsOf"),
    } : { ...data, debtKind };
    if (asset) update.mutate({ id: asset.id, asset: input });
    else create.mutate(input);
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader className="pr-8">
        <DialogTitle>{asset ? "Editar bien" : "Agregar bien"}</DialogTitle>
        <DialogDescription>Usá lo que estimás que recibirías al venderlo, no el precio de compra. No cambia tu presupuesto.</DialogDescription>
      </DialogHeader>
      <Field id="wealth-name" label="Nombre"><Input className="min-h-11" id="wealth-name" name="name" required maxLength={120} defaultValue={asset?.name} /></Field>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <Field id="wealth-value" label="Valor de reventa"><Input className="min-h-11" id="wealth-value" name="resaleValue" required inputMode="decimal" pattern={moneyPattern} defaultValue={asset?.resaleValue} /></Field>
        <Field id="wealth-currency" label="Moneda"><select className={choiceClass} id="wealth-currency" value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option value="ARS">ARS</option><option value="USD">USD</option></select></Field>
      </div>
      <Field id="wealth-date" label="Fecha de tasación"><Input className="min-h-11" id="wealth-date" name="valuedOn" type="date" required defaultValue={asset?.valuedOn} /></Field>
      <Field id="wealth-debt-kind" label="Deuda asociada">
        <select className={choiceClass} id="wealth-debt-kind" value={debtKind} onChange={e => setDebtKind(e.target.value as DebtKind)}>
          <option value="none">Sin deuda asociada</option>
          <option value="already_recorded">Ya está en tarjetas o cuotas</option>
          <option value="external">Pendiente fuera de Buckets</option>
        </select>
      </Field>
      {debtKind === "already_recorded" && <p className="text-sm text-muted-foreground">No se descuenta otra vez del valor de tus bienes.</p>}
      {debtKind === "external" && <div className="grid gap-3 sm:grid-cols-2">
        <Field id="wealth-balance" label={`Saldo para cancelar (${currency})`}><Input className="min-h-11" id="wealth-balance" name="debtAmount" required inputMode="decimal" pattern={moneyPattern} defaultValue={asset?.debtAmount ?? ""} /></Field>
        <Field id="wealth-debt-date" label="Fecha del saldo"><Input className="min-h-11" id="wealth-debt-date" name="debtAsOf" type="date" required defaultValue={asset?.debtAsOf ?? ""} /></Field>
      </div>}
      <Field id="wealth-note" label="Nota (opcional)"><Input className="min-h-11" id="wealth-note" name="note" maxLength={500} defaultValue={asset?.note ?? ""} /></Field>
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      <DialogFooter><Button type="submit" className="min-h-11" disabled={pending}>{pending ? "Guardando…" : "Guardar bien"}</Button></DialogFooter>
    </form>
  );
}

export default function WealthPage() {
  const query = api.wealth.get.useQuery();
  const utils = api.useUtils();
  const [editing, setEditing] = useState<Asset | "new" | null>(null);
  const [retiring, setRetiring] = useState<Asset | null>(null);
  const archive = api.wealth.archive.useMutation({ onSuccess: async () => {
    await utils.wealth.get.invalidate();
    setRetiring(null);
  } });
  const data = query.data;

  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1"><h1 className="text-2xl font-semibold">Patrimonio</h1><p className="text-sm text-muted-foreground">Lo que tenés menos lo que debés. No es plata para asignar.</p></div>
        <Button type="button" className="min-h-11" onClick={() => setEditing("new")}>Agregar bien</Button>
      </header>

      <QueryState loading={query.isLoading} error={query.error?.message} onRetry={() => { void query.refetch(); }} />
      {data && <>
        <section aria-label="Patrimonio neto estimado" className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6">
          <div>
            <h2 className="text-sm font-medium">Total estimado</h2>
            {data.totalArs !== null || data.totalUsd !== null ? <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {data.totalArs !== null && <p className="text-3xl font-semibold tabular-nums">{formatCurrency(data.totalArs, "ARS")}</p>}
              {data.totalUsd !== null && <p className="text-base font-medium tabular-nums">{formatCurrency(data.totalUsd, "USD")}</p>}
            </div> : <p className="mt-1 text-sm text-muted-foreground">Configurá una referencia USD/ARS para ver el total convertido.</p>}
            {data.fxRateUsdArs && <p className="mt-1 text-xs text-muted-foreground">Referencia: {formatCurrency(data.fxRateUsdArs, "ARS")} por USD.</p>}
          </div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {data.rows.map(row => <div key={row.currency} className="rounded-lg border p-3">
              <h3 className="text-sm font-semibold">{row.currency}</h3>
              <dl className="mt-2 grid gap-1 text-sm">
                {[
                  ["Financiero registrado", row.ledgerNet],
                  ["Cuotas aún no cargadas en tarjeta", row.pendingInstallments === "0" ? "0" : "-" + row.pendingInstallments],
                  ["Bienes estimados", row.goods],
                  ["Deudas externas de bienes", row.externalDebt === "0" ? "0" : "-" + row.externalDebt],
                  ["Neto en esta moneda", row.net],
                ].map(([label, value]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{formatCurrency(value, row.currency)}</dd></div>)}
              </dl>
            </div>)}
          </div>
        </section>
        <section aria-labelledby="wealth-assets-heading" className="grid min-w-0 gap-3">
          <h2 id="wealth-assets-heading" className="text-lg font-semibold">Bienes</h2>
          <QueryState empty={data.assets.length === 0} emptyText="Todavía no agregaste bienes. Podés cargar un vehículo o un equipo con su valor de reventa." />
          {data.assets.length > 0 && <ul className="grid gap-3">
            {data.assets.map(asset => <li key={asset.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4">
              <div className="min-w-0 space-y-1 break-words">
                <h3 className="font-semibold">{asset.name}</h3>
                <p className="text-sm tabular-nums">{formatCurrency(asset.resaleValue, asset.currency)} estimados al {dateText(asset.valuedOn)}</p>
                {asset.debtKind === "already_recorded" && <p className="text-sm text-muted-foreground">Deuda ya incluida en el patrimonio financiero.</p>}
                {asset.debtAmount && asset.debtAsOf && <p className="text-sm text-muted-foreground">Saldo externo: {formatCurrency(asset.debtAmount, asset.currency)} al {dateText(asset.debtAsOf)}.</p>}
                {asset.note && <p className="text-sm text-muted-foreground">{asset.note}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="min-h-11" aria-label={`Editar ${asset.name}`} onClick={() => setEditing(asset)}>Editar</Button>
                <Button type="button" variant="ghost" className="min-h-11" aria-label={`Retirar ${asset.name}`} onClick={() => { archive.reset(); setRetiring(asset); }}>Retirar</Button>
              </div>
            </li>)}
          </ul>}
        </section>
      </>}

      <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {editing && <AssetForm key={editing === "new" ? "new" : editing.id} asset={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>

      <Dialog open={retiring !== null} onOpenChange={open => { if (!open) setRetiring(null); }}>
        <DialogContent>
          <DialogHeader className="pr-8">
            <DialogTitle>Retirar {retiring?.name}</DialogTitle>
            <DialogDescription>El bien y su deuda externa dejarán de contar en el total. No registra una venta, un cobro ni un pago.</DialogDescription>
          </DialogHeader>
          {archive.error && <p role="alert" className="text-sm text-destructive">{archive.error.message}</p>}
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setRetiring(null)}>Cancelar</Button>
            <Button className="min-h-11" variant="destructive" disabled={archive.isPending} onClick={() => { if (retiring) archive.mutate({ id: retiring.id }); }}>
              {archive.isPending ? "Retirando…" : "Retirar bien"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
