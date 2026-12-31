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
export function envelopeDisplayAmounts(
  amount: string | null, currency: DisplayCurrency, rate: string | null | undefined,
  preference: DisplayCurrency,
): { primary: Amount; secondary?: Amount } | null {
  if (amount === null) return null;
  const source: Amount = { value: amount, currency, approximate: false };
  if (!referenceAvailable(rate)) return { primary: source };
  const other = currency === "ARS" ? "USD" : "ARS";
  const estimate: Amount = { value: fxConvert(money(amount), currency, other, money(rate!)).toFixed(), currency: other, approximate: true };
  return preference === source.currency
    ? { primary: source, secondary: estimate }
    : { primary: estimate, secondary: source };
}

export function EnvelopeCurrencyToggle({ fxRate }: { fxRate?: string | null }) {
  const { currency, setCurrency } = useEnvelopeDisplayCurrency();
  const available = referenceAvailable(fxRate);
  return <div className="envelope-display-control">
    <span className="envelope-display-label">Ver primero</span>
    <div role="group" aria-label="Moneda principal de sobres" className="envelope-display-toggle">
      {(["ARS", "USD"] as const).map(option =>
        <button key={option} type="button" aria-pressed={currency === option} disabled={!available}
          title={!available ? "Cargá el dólar de referencia para ver equivalentes" : undefined}
          onClick={() => setCurrency(option)}>{option}</button>)}
    </div>
    {!available && <span className="envelope-display-label">Sin cotización de referencia</span>}
  </div>;
}

export function EnvelopeDisplayAmount({ amount, currency, fxRate, className = "", primaryClassName = "", secondaryClassName = "", nominal = false, nativeFirst = false }: {
  amount: string | null;
  currency: DisplayCurrency;
  fxRate?: string | null;
  className?: string;
  primaryClassName?: string;
  secondaryClassName?: string;
  nominal?: boolean;
  /** Payment reserves retain their native denomination as the main amount. */
  nativeFirst?: boolean;
}) {
  const { currency: preference } = useEnvelopeDisplayCurrency();
  const values = envelopeDisplayAmounts(amount, currency, fxRate, nativeFirst ? currency : preference);
  if (!values) return <span className={className}><strong className={primaryClassName}>Sin cobertura</strong></span>;
  const display = (row: Amount) => {
    const formatted = formatCurrency(row.value, row.currency);
    const label = nominal ? `${row.currency} ${formatted.replace(/^(US\$|\$) /, "").replace(/,00$/, "")}` : formatted;
    return `${row.approximate ? "≈ " : ""}${label}`;
  };
  return <span className={`envelope-dual-amount ${className}`}>
    <strong className={primaryClassName} title={values.primary.approximate ? "Equivalente al dólar de referencia" : undefined}>{display(values.primary)}</strong>
    {values.secondary && <small className={`envelope-dual-reference ${secondaryClassName}`} title={values.secondary.approximate ? "Equivalente al dólar de referencia" : undefined}>{display(values.secondary)}</small>}
  </span>;
}
