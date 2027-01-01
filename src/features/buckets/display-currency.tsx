"use client";

import React, { useSyncExternalStore } from "react";
import { formatCurrency } from "@/lib/format";
import { fxConvert, money } from "@/lib/money";

export type DisplayCurrency = "ARS" | "USD";
const storageKey = "buckets-envelope-display-currency";
const changeEvent = "buckets-envelope-display-currency-change";
let inMemoryPreference: DisplayCurrency = "ARS";
let storageWriteFailed = false;

function readPreference(): DisplayCurrency {
  if (storageWriteFailed) return inMemoryPreference;
  try {
    return window.localStorage.getItem(storageKey) === "USD" ? "USD" : "ARS";
  } catch { return inMemoryPreference; }
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      storageWriteFailed = false;
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, onChange);
  };
}

function setPreference(currency: DisplayCurrency) {
  inMemoryPreference = currency;
  try {
    window.localStorage.setItem(storageKey, currency);
    storageWriteFailed = false;
  } catch { storageWriteFailed = true; }
  window.dispatchEvent(new Event(changeEvent));
}

export function useEnvelopeDisplayCurrency() {
  const currency = useSyncExternalStore(subscribe, readPreference, () => "ARS" as const);
  return { currency, setCurrency: setPreference };
}

type Amount = { value: string; currency: DisplayCurrency; approximate: boolean };
export function referenceAvailable(rate?: string | null) {
  try { return rate != null && money(rate).gt(0); } catch { return false; }
}

/** Presentation only. Never derive spending room from converted values or
 * materialize a different currency in the source ledger. */
export function envelopeDisplayAmount(
  amount: string | null, currency: DisplayCurrency, rate: string | null | undefined,
  preference: DisplayCurrency, estimated = false,
): Amount | null {
  if (amount === null) return null;
  if (preference === currency || !referenceAvailable(rate)) {
    return { value: amount, currency, approximate: estimated };
  }
  return { value: fxConvert(money(amount), currency, preference, money(rate!)).toFixed(), currency: preference, approximate: true };
}

export function EnvelopeCurrencyToggle({ fxRate }: { fxRate?: string | null }) {
  const { currency, setCurrency } = useEnvelopeDisplayCurrency();
  const available = referenceAvailable(fxRate);
  return <div className="envelope-display-control">
    <span className="envelope-display-label">Ver en</span>
    <div role="group" aria-label="Moneda de visualización de sobres" className="envelope-display-toggle">
      {(["ARS", "USD"] as const).map(option =>
        <button key={option} type="button" aria-pressed={currency === option} disabled={!available}
          title={!available ? "Cargá el dólar de referencia para ver equivalentes" : undefined}
          onClick={() => setCurrency(option)}>{option}</button>)}
    </div>
    {!available && <span className="envelope-display-label">Sin cotización de referencia</span>}
  </div>;
}

export function EnvelopeDisplayAmount({ amount, currency, fxRate, className = "", primaryClassName = "", nominal = false, nativeOnly = false, estimated = false }: {
  amount: string | null;
  currency: DisplayCurrency;
  fxRate?: string | null;
  className?: string;
  primaryClassName?: string;
  nominal?: boolean;
  /** Payment reserves retain their actual denomination; do not convert the debt. */
  nativeOnly?: boolean;
  /** Projected spending room is an estimate even in its canonical ARS denomination. */
  estimated?: boolean;
}) {
  const { currency: preference } = useEnvelopeDisplayCurrency();
  const value = envelopeDisplayAmount(amount, currency, fxRate, nativeOnly ? currency : preference, estimated);
  if (!value) return <span className={className}><strong className={primaryClassName}>Sin cobertura</strong></span>;
  const formatted = formatCurrency(value.value, value.currency);
  const label = nominal ? `${value.currency} ${formatted.replace(/^(US\$|\$) /, "").replace(/,00$/, "")}` : formatted;
  return <span className={`envelope-display-amount ${className}`}>
    <strong className={primaryClassName} title={value.approximate ? referenceAvailable(fxRate) ? "Estimado según el dólar de referencia" : "Monto estimado" : undefined}>{value.approximate ? "≈ " : ""}{label}</strong>
  </span>;
}
