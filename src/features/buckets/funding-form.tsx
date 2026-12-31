"use client";
import React from "react";
import { useState } from "react";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type Account = {
  id: string;
  name: string;
  currency: string;
  type: string;
};

type FondearPayload =
  | { amount: string }
  | { amount: string; sourceCurrency: "ARS" | "USD"; indicativeRate: string };

export function FondearForm({
  bucketCurrency,
  isMultiCurrency,
  accounts,
  amount,
  setAmount,
  isPending,
  onSubmit,
}: {
  bucketCurrency: string;
  isMultiCurrency: boolean;
  accounts: Account[];
  amount: string;
  setAmount: (v: string) => void;
  isPending: boolean;
  onSubmit: (payload: FondearPayload) => void;
}) {
  const currencies = [...new Set(accounts.map((a) => a.currency))];
  const [sourceCurrency, setSourceCurrency] = useState(bucketCurrency);
  const [indicativeRate, setIndicativeRate] = useState("");

  const isCross = isMultiCurrency && sourceCurrency !== bucketCurrency;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!amount.trim()) return;
    if (isCross) {
      if (!indicativeRate.trim()) return;
      onSubmit({
        amount: amount.trim(),
        sourceCurrency: sourceCurrency as "ARS" | "USD",
        indicativeRate: indicativeRate.trim(),
      });
    } else {
      onSubmit({ amount: amount.trim() });
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
      {isMultiCurrency && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="fund-src-cur">¿Con qué moneda fondeás?</Label>
          <select
            id="fund-src-cur"
            className={selectClass}
            value={sourceCurrency}
            onChange={(e) => {
              setSourceCurrency(e.target.value);
              setIndicativeRate("");
            }}
          >
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      )}

      <div
        className={`flex ${isMultiCurrency ? "flex-col gap-2" : "items-end gap-2"}`}
      >
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="amount">Fondear este mes</Label>
          <Input
            id="amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
          />
        </div>

        {isCross && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="fund-rate">
              Cotización (1 {sourceCurrency} = ? {bucketCurrency})
            </Label>
            <Input
              id="fund-rate"
              inputMode="decimal"
              value={indicativeRate}
              onChange={(e) => setIndicativeRate(e.target.value)}
              placeholder="0"
            />
          </div>
        )}

        {isMultiCurrency ? (
          <Button type="submit" disabled={isPending} className="self-start">
            {isPending ? "..." : "Fondear"}
          </Button>
        ) : (
          <Button type="submit" disabled={isPending}>
            {isPending ? "..." : "Fondear"}
          </Button>
        )}
      </div>
    </form>
  );
}

/** This assignment never chooses a cash account, currency, or exchange rate. */
export function BudgetFundingForm({
  amount, setAmount, isPending, onSubmit, operation = "fund", maxArs,
}: {
  amount: string;
  setAmount: (value: string) => void;
  isPending: boolean;
  onSubmit: (payload: { amountArs: string; clientMutationId: string }) => void;
  operation?: "fund" | "release" | "reassign";
  maxArs?: string | null;
}) {
  const inputId = React.useId();
  const attempt = React.useRef<{ amount: string; id: string } | null>(null);
  const normalized = amount.trim().replace(",", ".");
  const valid = /^\d{1,14}(?:\.\d{1,4})?$/.test(normalized) && Number(normalized) > 0 && (operation === "fund" || (maxArs != null && Number(normalized) <= Number(maxArs)));
  const label = operation === "fund" ? "Fondear este mes (ARS)" : operation === "release" ? "Monto a devolver (ARS)" : "Monto a reasignar (ARS)";
  const button = operation === "fund" ? "Fondear" : operation === "release" ? "Devolver" : "Reasignar";
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (!valid || isPending) return;
      if (attempt.current?.amount !== normalized) {
        attempt.current = { amount: normalized, id: crypto.randomUUID() };
      }
      onSubmit({ amountArs: normalized, clientMutationId: attempt.current.id });
    }}>
      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>{label}</Label>
        <Input id={inputId} inputMode="decimal" value={amount}
          onChange={(event) => { attempt.current = null; setAmount(event.target.value); }} placeholder="0" />
      </div>
      <p className="text-xs text-muted-foreground">{operation === "fund" ? "Desde Para asignar, sin cambiar pesos ni dólares de tus cuentas." : "Ajusta el presupuesto en pesos, sin mover dinero de tus cuentas."}</p>
      {operation !== "fund" && <p className="text-xs text-muted-foreground">Máximo: {maxArs == null ? "Sin cobertura disponible" : formatCurrency(maxArs, "ARS")}</p>}
      <Button type="submit" disabled={isPending || !valid}>{isPending ? "…" : button}</Button>
    </form>
  );
}
