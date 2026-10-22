"use client";
import React, { useState } from "react";
import Decimal from "decimal.js";
import { formatCurrency } from "@/lib/format";
import type { FeatureClient } from "@/features/shared/client";

type Selection = NonNullable<NonNullable<Awaited<ReturnType<FeatureClient["contactsWorkspace"]>>["detail"]>["selection"]>;
type Accounts = Awaited<ReturnType<FeatureClient["featureOptions"]>>["accounts"];

export function ScopedSettlement({ selection, accounts, contactId, requestId, busy, submit }: {
  selection: Selection; accounts: Accounts; contactId: string; requestId: string; busy: boolean;
  submit: (input: unknown) => Promise<void>;
}) {
  const [currency, setCurrency] = useState("ARS");
  const [recoveryIds, setRecoveryIds] = useState<string[]>([]);
  const [debtIds, setDebtIds] = useState<string[]>([]);
  const [direction, setDirection] = useState("receive");
  const [amount, setAmount] = useState("");
  const recoveries = selection.recoveries.filter((r) => r.currency === currency);
  const debts = selection.debts.filter((d) => d.currency === currency);
  const selectedRecoveries = recoveries.filter((r) => recoveryIds.includes(r.id));
  const selectedDebts = debts.filter((d) => debtIds.includes(d.id));
  const credit = selectedRecoveries.reduce((sum, r) => sum.plus(r.amount), new Decimal(0));
  const debt = selectedDebts.reduce((sum, d) => sum.plus(d.amount), new Decimal(0));
  const net = credit.minus(debt);
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id];
  return <details className="rounded border p-4">
    <summary className="font-semibold">Liquidar gastos identificados</summary>
    <p className="my-3">Elegí los recuperos y las deudas de gastos que querés liquidar. Los asientos no seleccionados permanecen intactos. Un neto total cero no confirma que los ajustes antiguos estén conciliados.</p>
    <form className="grid gap-4" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void submit({ contactId, currency, direction, amount: direction === "offset" ? undefined : amount,
        accountId: direction === "offset" ? undefined : data.get("account"), reason: data.get("reason"),
        netMutual: data.has("net"), clientMutationId: requestId,
        scope: { recoveries: selectedRecoveries.map(({ id, amount }) => ({ id, amount })), debts: selectedDebts.map(({ id, amount }) => ({ id, amount })) },
      });
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <label>Moneda de la selección<select className="ml-2 rounded border p-2" value={currency} onChange={(e) => { setCurrency(e.target.value); setRecoveryIds([]); setDebtIds([]); setAmount(""); }}><option>ARS</option><option>USD</option></select></label>
        <fieldset className="grid min-w-0 gap-2"><legend>Recuperos pendientes</legend>
          <button type="button" className="min-h-11 rounded border p-2" onClick={() => setRecoveryIds(recoveries.map((r) => r.id))}>Seleccionar todos los recuperos de {currency}</button>
          {recoveries.map((r) => <label key={r.id} className="flex min-h-11 items-start gap-2 break-words"><input type="checkbox" checked={recoveryIds.includes(r.id)} onChange={() => setRecoveryIds(toggle(recoveryIds, r.id))} />{r.description ?? "Recupero"} · {formatCurrency(r.amount, currency)}</label>)}
          {!recoveries.length && <p>No hay recuperos pendientes en esta moneda.</p>}
        </fieldset>
        <fieldset className="grid min-w-0 gap-2"><legend>Deudas por gastos pagados por el contacto</legend>
          {debts.map((d) => <label key={d.id} className="flex min-h-11 items-start gap-2 break-words"><input type="checkbox" checked={debtIds.includes(d.id)} onChange={() => setDebtIds(toggle(debtIds, d.id))} />{d.description ?? "Gasto del contacto"} · {formatCurrency(d.amount, currency)}</label>)}
          {selection.blockedCurrencies.includes(currency) && <p role="alert">Hay liquidaciones previas sin asignación por gasto. No se puede determinar qué deudas siguen disponibles para seleccionar.</p>}
          {!debts.length && !selection.blockedCurrencies.includes(currency) && <p>No hay deudas de gastos disponibles en esta moneda.</p>}
        </fieldset>
        <div role="status" className="rounded border p-3">
          <p>Recuperos seleccionados: {formatCurrency(credit.toString(), currency)}</p>
          <p>Compensación seleccionada: {formatCurrency(debt.toString(), currency)}</p>
          <p>Neto seleccionado: {formatCurrency(net.toString(), currency)}</p>
          <p>Fuera de selección: {recoveries.length - selectedRecoveries.length} recuperos y {debts.length - selectedDebts.length} deudas de gastos. Los ajustes manuales no participan.</p>
        </div>
        <label>Operación seleccionada<select value={direction} onChange={(e) => setDirection(e.target.value)} className="w-full rounded border p-2"><option value="receive">Recibí dinero</option><option value="offset">Sólo compensar, sin transferencia</option></select></label>
        {direction === "receive" && <>
          <label>Importe recibido por los gastos seleccionados<input required value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="w-full rounded border p-2" /></label>
          <button type="button" disabled={!net.gt(0)} className="min-h-11 rounded border p-2" onClick={() => setAmount(net.toString())}>Usar neto seleccionado</button>
          <label>Cuenta del cobro seleccionado<select required name="account" className="w-full rounded border p-2"><option value="">Elegí cuenta</option>{accounts.filter((a) => a.type !== "credit_card" && a.currency === currency).map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></label>
        </>}
        <label>Motivo de la liquidación seleccionada<input name="reason" required maxLength={500} className="w-full rounded border p-2" /></label>
        <label className="flex min-h-11 items-start gap-2"><input type="checkbox" name="net" required />Confirmo la compensación seleccionada; los demás asientos quedan fuera.</label>
        <button disabled={!selectedRecoveries.length || net.lt(0) || (direction === "offset" && debt.isZero())} className="min-h-11 rounded border p-2">Confirmar liquidación seleccionada</button>
      </fieldset>
    </form>
  </details>;
}
