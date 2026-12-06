"use client";

import { useState } from "react";
import { api } from "@/trpc/react";
import { formatNativeCurrency } from "@/lib/format-native-currency";

type Account = { id: string; name: string; currency: string };
type Anchor = { accountId: string; currency: "ARS" | "USD"; opening?: string; closing?: string };

export function HistoricalAccountCheck({ month, accounts }: { month: string; accounts: Account[] }) {
  const [accountId, setAccountId] = useState("");
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const account = accounts.find(({ id }) => id === accountId);
  const check = api.overview.compareHistoricalAccountBalances.useMutation();
  const comparison = check.data?.accountComparison?.accounts.find((row) => row.accountId === accountId);
  const reset = () => check.reset();
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer font-medium">Comparar con un extracto</summary>
      <p className="text-muted-foreground">
        Ingresá el saldo en la misma moneda al inicio o al cierre del mes. No se guarda ni habilita el cierre.
      </p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        if (!account || (account.currency !== "ARS" && account.currency !== "USD")) return;
        const candidate = {
          accountId, currency: account.currency,
          opening: opening.trim().replace(",", ".") || undefined,
          closing: closing.trim().replace(",", ".") || undefined,
        } satisfies Anchor;
        if (!candidate.opening && !candidate.closing) return;
        check.mutate({ month, accountAnchors: [candidate] });
      }}>
        <label className="grid gap-1">Cuenta
          <select required value={accountId} onChange={(event) => {
            setAccountId(event.currentTarget.value);
            setOpening("");
            setClosing("");
            reset();
          }} className="rounded border bg-background px-2 py-1">
            <option value="">Elegí una cuenta</option>
            {accounts.filter(({ currency }) => currency === "ARS" || currency === "USD").map((row) =>
              <option key={row.id} value={row.id}>{row.name} ({row.currency})</option>)}
          </select>
        </label>
        <label className="grid gap-1">Apertura
          <input inputMode="decimal" placeholder="Sin separador de miles" value={opening}
            onChange={(event) => { setOpening(event.currentTarget.value); reset(); }}
            className="rounded border bg-background px-2 py-1" />
        </label>
        <label className="grid gap-1">Cierre
          <input inputMode="decimal" placeholder="Sin separador de miles" value={closing}
            onChange={(event) => { setClosing(event.currentTarget.value); reset(); }}
            className="rounded border bg-background px-2 py-1" />
        </label>
        <button type="submit" disabled={!account || (!opening.trim() && !closing.trim()) || check.isPending}
          className="rounded border px-3 py-1 disabled:opacity-50">Comparar saldos</button>
      </form>
      {check.isPending && <p role="status">Comparando…</p>}
      {check.isError && <p role="alert">No se pudo comparar. Verificá el importe o volvé a intentar.</p>}
      {comparison && <div role="status">
        {comparison.currencyMismatch ? <p>La moneda de la referencia no coincide con la cuenta.</p>
          : (["opening", "closing"] as const).map((key) => {
            const value = comparison[key];
            return <p key={key}>
              {key === "opening" ? "Apertura" : "Cierre"}:{" "}
              {value.status === "missing" ? "Sin referencia" : value.status === "match" ? "Coincide" : <>
                Diferencia (libro menos extracto): {value.difference} {comparison.currency}.
                {" "}(Libro: {formatNativeCurrency(value.ledger, comparison.currency)})
              </>}
            </p>;
          })}
      </div>}
    </details>
  );
}
