"use client";

import React, { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/format";
import { money } from "@/lib/money";
import { RuleReview } from "@/features/rules/review";
import {
  buildMovementCommand,
  type MovementCreateCommand,
  type MovementOptions,
} from "./command";
import type { MovementRuleDecision } from "./transport";

export type MovementCommandTransport = {
  create: (command: MovementCreateCommand) => Promise<"saved" | "queued" | void>;
  previewRules: (command: MovementCreateCommand) => Promise<MovementRuleDecision>;
};
type OptionsStatus = "loading" | "error" | "ready";
export type MovementFormType =
  | "income"
  | "expense"
  | "contact_expense"
  | "transfer"
  | "credit_payment";

const typeLabels: Record<MovementFormType, string> = {
  expense: "Gasto",
  income: "Ingreso",
  contact_expense: "Pagó un contacto",
  transfer: "Transferencia / Cambio",
  credit_payment: "Pago de tarjeta",
};
const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function localDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function SharedMovementForm({
  options,
  optionsStatus,
  onRefresh,
  transport,
  onBack,
  initialType = "expense",
  onTypeChange,
  origin = "web",
  createClientMutationId = () => crypto.randomUUID(),
}: {
  options: MovementOptions | null;
  optionsStatus: OptionsStatus;
  onRefresh: () => void;
  transport: MovementCommandTransport;
  onBack?: () => void;
  initialType?: MovementFormType;
  onTypeChange?: (type: MovementFormType) => void;
  origin?: "web" | "mobile";
  createClientMutationId?: () => string;
}) {
  const [type, setType] = useState<MovementFormType>(initialType);
  const [accountFromId, setAccountFromId] = useState("");
  const [accountToId, setAccountToId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [contactId, setContactId] = useState("");
  const [amount, setAmount] = useState("");
  const [myShare, setMyShare] = useState("");
  const [sharedExpense, setSharedExpense] = useState(false);
  const [sharedWith, setSharedWith] = useState("");
  const [rate, setRate] = useState("");
  const [convertMatchedBuckets, setConvertMatchedBuckets] = useState(true);
  const [description, setDescription] = useState("");
  const [occurredDate, setOccurredDate] = useState(localDate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ruleReview, setRuleReview] = useState<{
    command: MovementCreateCommand;
    decision: MovementRuleDecision;
  } | null>(null);
  const mutationIdentity = useRef<{ signature: string; id: string } | null>(null);

  const realAccounts = options?.accounts.filter((account) => account.type !== "credit_card") ?? [];
  const cardAccounts = options?.accounts.filter((account) => account.type === "credit_card") ?? [];
  const assignableBuckets = options?.buckets.filter((bucket) => !bucket.isPaymentBucket) ?? [];
  const from = options?.accounts.find((account) => account.id === accountFromId);
  const to = options?.accounts.find((account) => account.id === accountToId);
  const bucket = options?.buckets.find((item) => item.id === bucketId);
  const amountCurrency = type === "income"
    ? to?.currency
    : type === "contact_expense"
      ? bucket?.currency
      : from?.currency;
  const fxRequired = (type === "expense" && !!from && !!bucket && from.currency !== bucket.currency)
    || (type === "transfer" && !!from && !!to && from.currency !== to.currency);
  const suggestedConversion = useMemo(() => {
    if (!options || type !== "transfer" || !from || !to || from.currency === to.currency || !amount.trim()) return null;
    try {
      return buildMovementCommand({
        type, amount, accountFromId, accountToId, occurredDate, rate,
        convertMatchedBuckets, clientMutationId: "00000000-0000-4000-8000-000000000000",
      }, options);
    } catch {
      return null;
    }
  }, [options, type, from, to, amount, accountFromId, accountToId, occurredDate, rate, convertMatchedBuckets]);
  const conversions = suggestedConversion?.type === "exchange" ? suggestedConversion.bucketConversions ?? [] : [];
  const isCrossCurrencyTransfer = type === "transfer" && !!from && !!to && from.currency !== to.currency;
  const previewRate = rate.trim() || options?.fxRateUsdArs;
  const fxPreview = isCrossCurrencyTransfer && suggestedConversion?.type === "exchange"
    ? suggestedConversion
    : null;
  const fxPreviewError = isCrossCurrencyTransfer && amount.trim() && !fxPreview
    ? (() => {
        try {
          if (!money(amount).gt(0)) return "Ingresá un monto mayor a 0 para calcular el destino.";
          if (!previewRate || !money(previewRate).gt(0)) return "Ingresá una cotización válida para calcular el monto destino.";
        } catch {
          return "Ingresá un monto y una cotización válidos para calcular el destino.";
        }
        return "No se pudo calcular el destino con estos datos.";
      })()
    : null;

  function resetAfterSave() {
    mutationIdentity.current = null;
    setAmount("");
    setMyShare("");
    setSharedExpense(false);
    setSharedWith("");
    setContactId("");
    setRate("");
    setDescription("");
    setError(null);
  }

  async function send(command: MovementCreateCommand): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const result = await transport.create(command);
      if (result !== "queued") resetAfterSave();
      setRuleReview(null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "No se pudo registrar el movimiento.";
      if (message.includes("Regla pendiente de revisión")) {
        try {
          setRuleReview({ command, decision: await transport.previewRules(command) });
        } catch (previewError) {
          setError(previewError instanceof Error ? previewError.message : message);
        }
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options) return;
    try {
      const draft = {
        type,
        amount,
        accountFromId,
        accountToId,
        bucketId,
        contactId,
        myShare,
        sharedExpense,
        sharedWith,
        rate,
        convertMatchedBuckets,
        description,
        occurredDate,
        origin,
      };
      const signature = JSON.stringify(draft);
      if (mutationIdentity.current?.signature !== signature) {
        mutationIdentity.current = { signature, id: createClientMutationId() };
      }
      const command = buildMovementCommand({
        ...draft,
        clientMutationId: mutationIdentity.current.id,
      }, options);
      void send(command);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Revisá los datos del movimiento.");
    }
  }

  async function finishRuleReview(mode: "apply" | "bypass") {
    if (!ruleReview) return;
    const { command, decision } = ruleReview;
    const confirmed = mode === "bypass"
      ? { ...command, ruleMode: "bypass" as const }
      : {
          ...command,
          confirmedRuleId: decision.chosen?.id,
          confirmedRuleVersion: decision.chosen?.version,
        };
    await send(confirmed);
  }

  if (optionsStatus === "loading") return <p role="status" className="text-sm text-muted-foreground">Cargando las opciones del movimiento…</p>;
  if (optionsStatus === "error" || !options) return (
    <section className="space-y-3 rounded-xl border border-destructive/40 p-4" role="alert">
      <p>No se pudieron cargar las cuentas, categorías y contactos.</p>
      <Button type="button" variant="outline" onClick={onRefresh}>Actualizar opciones</Button>
    </section>
  );
  if (options.accounts.length === 0) return <p className="text-sm text-muted-foreground">Creá al menos una cuenta antes de cargar movimientos.</p>;

  const accountChoices = type === "income" ? realAccounts : type === "credit_payment" ? realAccounts : type === "transfer" ? realAccounts : options.accounts;
  const accountSelect = (label: string, value: string, onChange: (id: string) => void, choices: MovementOptions["accounts"]) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`movement-${label}`}>{label}</Label>
      <select id={`movement-${label}`} aria-label={label} className={selectClass} value={value} onChange={(event) => onChange(event.target.value)} required>
        <option value="" disabled>Elegí una cuenta</option>
        {choices.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
      </select>
    </div>
  );
  const bucketSelect = (label: string, optional = false) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor="movement-bucket">{label}</Label>
      <select id="movement-bucket" aria-label={label} className={selectClass} value={bucketId} onChange={(event) => setBucketId(event.target.value)} required={!optional}>
        <option value="">{optional ? "Sin categoría" : "Elegí una categoría"}</option>
        {assignableBuckets.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.currency})</option>)}
      </select>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-4">
        {onBack && <div className="flex justify-end"><Button type="button" variant="outline" onClick={onBack}>Volver</Button></div>}
        {ruleReview && <RuleReview
          decision={ruleReview.decision}
          onApply={() => void finishRuleReview("apply")}
          onBypass={() => void finishRuleReview("bypass")}
          onCancel={() => setRuleReview(null)}
        />}
        <Card className="glass-panel">
          <CardContent className="p-4 sm:p-6">
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="movement-type">Tipo de movimiento</Label>
                <select id="movement-type" aria-label="Tipo de movimiento" className={selectClass} value={type} onChange={(event) => { const next = event.target.value as MovementFormType; setType(next); onTypeChange?.(next); }}>
                  {(Object.keys(typeLabels) as MovementFormType[]).map((value) => <option key={value} value={value}>{typeLabels[value]}</option>)}
                </select>
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="movement-amount">Monto{amountCurrency ? ` (${amountCurrency})` : ""}</Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-primary">$</span>
                  <Input id="movement-amount" aria-label="Monto" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" required className="h-16 rounded-2xl pl-10 text-3xl font-semibold tracking-tight tabular-nums" />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="movement-date">Fecha</Label>
                <Input id="movement-date" type="date" value={occurredDate} onChange={(event) => setOccurredDate(event.target.value)} />
              </div>

              {type === "expense" && accountSelect("Cuenta", accountFromId, setAccountFromId, accountChoices)}
              {type === "transfer" && accountSelect("Cuenta origen", accountFromId, setAccountFromId, realAccounts)}
              {type === "credit_payment" && accountSelect("Pagás desde", accountFromId, setAccountFromId, realAccounts)}
              {type === "income" && accountSelect("Cuenta destino", accountToId, setAccountToId, realAccounts)}
              {type === "transfer" && accountSelect("Cuenta destino", accountToId, setAccountToId, realAccounts)}
              {type === "credit_payment" && accountSelect("Tarjeta", accountToId, setAccountToId, cardAccounts)}
              {type === "expense" && bucketSelect(from?.type === "credit_card" ? "Categoría" : "Categoría (opcional)", from?.type !== "credit_card")}
              {type === "expense" && from?.type === "credit_card" && assignableBuckets.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Creá una categoría disponible antes de cargar un gasto con tarjeta.</p>}
              {type === "transfer" && realAccounts.length < 2 && <p className="text-sm text-muted-foreground sm:col-span-2">Necesitás dos cuentas reales para transferir o cambiar moneda.</p>}
              {type === "income" && realAccounts.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Necesitás una cuenta real como destino del ingreso.</p>}
              {type === "credit_payment" && (realAccounts.length === 0 || cardAccounts.length === 0) && <p className="text-sm text-muted-foreground sm:col-span-2">Necesitás una cuenta real y una tarjeta de la misma moneda.</p>}

              {type === "contact_expense" && <>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="movement-contact">Contacto que pagó</Label>
                  <select id="movement-contact" aria-label="Contacto que pagó" className={selectClass} value={contactId} onChange={(event) => setContactId(event.target.value)} required>
                    <option value="">Elegí un contacto</option>
                    {options.contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
                  </select>
                </div>
                {options.contacts.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Creá un contacto antes de registrar un gasto que pagó otra persona.</p>}
                {bucketSelect("Categoría")}
                {assignableBuckets.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Creá una categoría disponible para registrar el consumo.</p>}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="movement-my-share">Mi parte</Label>
                  <Input id="movement-my-share" aria-label="Mi parte" inputMode="decimal" value={myShare} onChange={(event) => setMyShare(event.target.value)} placeholder={amount || "0"} required />
                </div>
                <p className="text-sm text-muted-foreground sm:col-span-2">No mueve tus cuentas reales: descuenta sólo tu parte del sobre y registra lo que le debés al contacto.</p>
              </>}

              {type === "expense" && <div className="flex flex-col gap-3 sm:col-span-2">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-input bg-background/30 px-3 text-sm">
                  <input type="checkbox" checked={sharedExpense} onChange={(event) => { setSharedExpense(event.target.checked); if (!event.target.checked) setSharedWith(""); }} className="size-4 accent-primary" />
                  <span>Es un gasto compartido</span>
                </label>
                {sharedExpense && <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-shared-with">A recuperar de (opcional)</Label><Input id="movement-shared-with" value={sharedWith} onChange={(event) => setSharedWith(event.target.value)} placeholder="Nombre o referencia" /></div>
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-own-share">Mi parte</Label><Input id="movement-own-share" aria-label="Mi parte" inputMode="decimal" value={myShare} onChange={(event) => setMyShare(event.target.value)} placeholder={amount || "0"} required /></div>
                </div>}
                {sharedExpense && amount && myShare && (() => {
                  try { return money(amount).gt(money(myShare)) ? <p className="text-sm text-primary">A recuperar: {formatCurrency(money(amount).minus(money(myShare)).toString(), from?.currency ?? "ARS")}</p> : null; } catch { return null; }
                })()}
              </div>}

              {fxRequired && <div className="flex flex-col gap-2">
                <Label htmlFor="movement-rate">Cotización (pesos por dólar)</Label>
                <Input id="movement-rate" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} placeholder={options.fxRateUsdArs || "1300"} required={!options.fxRateUsdArs} />
              </div>}

              {type === "transfer" && from && to && from.currency !== to.currency && conversions.length > 0 && <div className="flex flex-col gap-3 rounded-xl border border-input bg-background/30 p-3 sm:col-span-2">
                <label className="flex cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={convertMatchedBuckets} onChange={(event) => setConvertMatchedBuckets(event.target.checked)} className="size-4 accent-primary" /><span>Proponer conversión de sobres con el mismo nombre</span></label>
                {convertMatchedBuckets && <><ul className="space-y-1 text-sm text-muted-foreground">{conversions.map((item) => <li key={`${item.bucketFromId}-${item.bucketToId}`}>{options.buckets.find((candidate) => candidate.id === item.bucketFromId)?.name}: {formatCurrency(item.amountFrom, from.currency)} → {formatCurrency(item.amountTo, to.currency)}</li>)}</ul><p className="text-xs text-muted-foreground">Sólo usa saldo firme del sobre de origen; no convierte reservas ni sobres de pago. Revisá cada importe antes de confirmar.</p></>}
              </div>}

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="movement-description">Descripción (opcional)</Label>
                <Input id="movement-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Café, alquiler, sueldo…" />
              </div>
              {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
              <Button type="submit" disabled={saving} className="h-11 w-full rounded-xl sm:col-span-2 sm:w-fit">{saving ? "Cargando…" : "Cargar movimiento"}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
      <aside className="rounded-xl border border-input bg-background/30 p-4 text-sm" aria-label="Efecto del movimiento">
        <h2 className="font-medium">Efecto estimado</h2>
        {type === "contact_expense" ? <p className="mt-2 text-muted-foreground">No cambia las cuentas reales. Registra tu parte en el sobre seleccionado y crea el saldo a recuperar.</p>
          : type === "credit_payment" ? <p className="mt-2 text-muted-foreground">Registra el pago desde la cuenta elegida. El servidor valida el saldo firme del sobre de pago.</p>
            : isCrossCurrencyTransfer ? <>
              <p className="mt-2 text-muted-foreground">Cambio {from.currency} → {to.currency}. Esta vista previa usa la cotización que se enviará para registrar el cambio.</p>
              {fxPreview && previewRate && <div role="status" aria-label="Vista previa del cambio" className="mt-3 space-y-1 rounded-lg border border-input p-3 tabular-nums">
                <p>Monto origen: {money(fxPreview.amountFrom).toFixed(4)} {from.currency}</p>
                <p>Cotización aplicada: 1 USD = {money(previewRate).toFixed(4)} ARS</p>
                <p className="font-medium">Monto destino: {money(fxPreview.amountTo).toFixed(4)} {to.currency}</p>
              </div>}
              {fxPreviewError && <p role="status" className="mt-3 text-muted-foreground">{fxPreviewError}</p>}
            </>
              : type === "income" ? <p className="mt-2 text-muted-foreground">Aumenta el saldo real de {to?.name ?? "la cuenta destino"}; se refleja en Para asignar.</p>
                : <p className="mt-2 text-muted-foreground">El movimiento afecta {from?.name ?? "la cuenta elegida"}{bucket ? ` y ${bucket.name}` : ""}. Los saldos finales los determina el servidor.</p>}
      </aside>
    </div>
  );
}
