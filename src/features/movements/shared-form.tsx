"use client";

import { CardPaymentForm, type CardPaymentClient } from "./card-payment";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { FxSelectionEditor } from "./fx-selection";
import type { FxSelection } from "@/lib/fx-allocation";
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, CreditCard, Users } from "lucide-react";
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
const typeIcons = {
  expense: ArrowDownRight,
  income: ArrowUpRight,
  contact_expense: Users,
  transfer: ArrowLeftRight,
  credit_payment: CreditCard,
};
const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function localDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function formatExactAmount(value: string, currency: string): string {
  const decimal = money(value);
  const exact = /^\d+(?:\.\d+)?$/.test(value) ? value : decimal.toFixed(decimal.decimalPlaces());
  const [whole, fraction] = exact.split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${groupedWhole}${fraction ? `,${fraction}` : ""} ${currency}`;
}

export function SharedMovementForm({
  options,
  paymentClient,
  onPaymentSaved,
  ownerId,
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
  paymentClient?: CardPaymentClient;
  onPaymentSaved?: () => void;
  ownerId?: string;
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
  const [allocationSelections, setAllocationSelections] = useState<FxSelection[]>([]);
  const [amountReceived, setAmountReceived] = useState("");
  useEffect(() => { setAllocationSelections([]); setAmountReceived(""); }, [accountFromId, accountToId]);
  const [description, setDescription] = useState("");
  const [occurredDate, setOccurredDate] = useState(localDate);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [pendingCommand, setPendingCommand] = useState<MovementCreateCommand | null>(null);
  const [reviewCurrency, setReviewCurrency] = useState<string | null>(null);
  const [reviewDestinationCurrency, setReviewDestinationCurrency] = useState<string | null>(null);
  const [savedLocally, setSavedLocally] = useState(false);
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
        amountReceived, allocationSelections: [], clientMutationId: "00000000-0000-4000-8000-000000000000",
      }, options);
    } catch {
      return null;
    }
  }, [options, type, from, to, amount, accountFromId, accountToId, occurredDate, rate, amountReceived]);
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
    setAmountReceived("");
    setAllocationSelections([]);
    setDescription("");
    setError(null);
  }

  async function send(command: MovementCreateCommand): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const result = await transport.create(command);
      if (result !== "queued") {
        resetAfterSave();
        setPendingCommand(null);
        setReviewCurrency(null);
        setReviewDestinationCurrency(null);
        setStep("edit");
        setSavedLocally(false);
      } else {
        setSavedLocally(true);
      }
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
        allocationSelections,
        amountReceived,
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
      setError(null);
      setPendingCommand(command);
      setReviewCurrency(amountCurrency ?? "ARS");
      setReviewDestinationCurrency(to?.currency ?? null);
      setSavedLocally(false);
      setStep("review");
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

  function changeType(next: MovementFormType) {
    setType(next);
    onTypeChange?.(next);
  }

  function getImpactSummary(): string {
    if (type === "contact_expense") return "Registra el consumo propio y la deuda pendiente con el contacto.";
    if (type === "expense" && sharedExpense) return sharedWith.trim() ? "Registra el gasto y el importe pendiente de recuperar." : "Registra tu parte en el sobre. Agregá quién te debe para llevar el recupero pendiente.";
    if (type === "credit_payment") return "Usa la reserva de pago para reducir la deuda de la tarjeta.";
    if (type === "income") return `Aumenta el saldo real de ${to?.name ?? "la cuenta destino"}.`;
    if (isCrossCurrencyTransfer) return `Cambio ${from?.currency} → ${to?.currency}. La cotización define el importe de destino.`;
    return `El movimiento afecta ${from?.name ?? "la cuenta elegida"}${bucket ? ` y ${bucket.name}` : ""}. Revisá el importe y la cuenta antes de confirmar.`;
  }

  const pendingAmount = pendingCommand && "amountFrom" in pendingCommand
    ? pendingCommand.amountFrom
    : pendingCommand && "amountTo" in pendingCommand
      ? pendingCommand.amountTo
      : pendingCommand && "amount" in pendingCommand
        ? pendingCommand.amount
        : amount;
  const pendingCurrency = type === "contact_expense"
    ? bucket?.currency
    : type === "income"
      ? to?.currency
      : from?.currency;
  const selectedContactName = options?.contacts.find((contact) => contact.id === contactId)?.name;
  const pendingDetails = pendingCommand ? [
    ...(from && type !== "income" && type !== "contact_expense" ? [`Origen: ${from.name} (${from.currency})`] : []),
    ...(to && (type === "income" || type === "transfer" || type === "credit_payment") ? [`Destino: ${to.name} (${to.currency})`] : []),
    ...(bucket && (type === "expense" || type === "contact_expense") ? [`Categoría: ${bucket.name} (${bucket.currency})`] : []),
    ...(type === "contact_expense" && selectedContactName ? [`Contacto: ${selectedContactName}`] : []),
    ...(type === "expense" && sharedExpense && sharedWith.trim() ? [`A recuperar de: ${sharedWith.trim()}`] : []),
    ...(type === "contact_expense" || sharedExpense ? [`Mi parte: ${formatExactAmount(myShare || "0", pendingCurrency ?? "ARS")}`] : []),
    ...(isCrossCurrencyTransfer && pendingCommand.type === "exchange" ? [`Cotización efectiva: 1 USD = ${(from?.currency === "USD" ? money(pendingCommand.amountTo).div(pendingCommand.amountFrom) : money(pendingCommand.amountFrom).div(pendingCommand.amountTo)).toDecimalPlaces(8).toString()} ARS`] : []),
    `Fecha: ${occurredDate}`,
    `Descripción: ${description.trim() || "Sin descripción"}`,
  ] : [];

  if (optionsStatus === "loading") return <p role="status" className="text-sm text-muted-foreground">Cargando las opciones del movimiento…</p>;
  if (optionsStatus === "error" || !options) return (
    <section className="space-y-3 rounded-xl border border-destructive/40 p-4" role="alert">
      <p>No se pudieron cargar las cuentas, categorías y contactos.</p>
      <Button type="button" variant="outline" onClick={onRefresh}>Actualizar opciones</Button>
    </section>
  );
  if (options.accounts.length === 0) return <p className="text-sm text-muted-foreground">Creá al menos una cuenta antes de cargar movimientos.</p>;

  if (type === "credit_payment" && paymentClient) return <CardPaymentForm key={ownerId} ownerId={ownerId} options={options} client={paymentClient} onSaved={onPaymentSaved ?? onRefresh} onBack={() => { changeType("expense"); onBack?.(); }} />;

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
          error={error}
          busy={saving}
          decision={ruleReview.decision}
          onApply={() => void finishRuleReview("apply")}
          onBypass={() => void finishRuleReview("bypass")}
          onCancel={() => { setRuleReview(null); setPendingCommand(null); setReviewCurrency(null); setReviewDestinationCurrency(null); setStep("edit"); }}
        />}
        <Card className="glass-panel">
          <CardContent className="p-4 sm:p-6">
            {step === "review" && pendingCommand ? (
              <section role="region" aria-label="Revisar movimiento" className="grid gap-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-primary">Paso 2 de 2</p>
                  <h2 className="mt-1 text-lg font-semibold">Revisá antes de registrar</h2>
                </div>
                <div className="rounded-2xl border border-border bg-card p-4">
                  <p className="text-sm text-muted-foreground">{typeLabels[type]}</p>
                  <p className="mt-1 text-3xl font-semibold tabular-nums">{formatExactAmount(pendingAmount, reviewCurrency ?? pendingCurrency ?? "ARS")}</p>
                  <ul className="mt-3 space-y-1 border-t border-border pt-3 text-sm text-muted-foreground">
                    {pendingDetails.map((detail) => <li key={detail}>{detail}</li>)}
                  </ul>
                  {pendingCommand.type === "exchange" && <p className="mt-3 rounded-xl bg-background/50 p-3 text-sm">Destino estimado: {formatCurrency(pendingCommand.amountTo, reviewDestinationCurrency ?? "ARS")}</p>}
                  {pendingCommand.type === "exchange" && options && from && to && <div className="mt-3"><FxSelectionEditor readOnly exchange={{ ...pendingCommand, currencyFrom: from.currency, currencyTo: to.currency }} buckets={options.buckets} selections={pendingCommand.allocationSelections ?? []} onChange={() => {}} toAssign={options.toAssign} /></div>}
                  {pendingCommand.type === "exchange" && (pendingCommand.bucketConversions?.length ?? 0) > 0 && <div className="mt-3 border-t border-border pt-3 text-sm"><p className="font-medium">Conversión de sobres propuesta</p><ul className="mt-1 space-y-1 text-muted-foreground">{pendingCommand.bucketConversions?.map((conversion) => {
                    const sourceBucket = options?.buckets.find((item) => item.id === conversion.bucketFromId);
                    return <li key={`${conversion.bucketFromId}-${conversion.bucketToId}`}>{sourceBucket?.name ?? conversion.bucketFromId}: {formatCurrency(conversion.amountFrom, reviewCurrency ?? "ARS")} → {formatCurrency(conversion.amountTo, reviewDestinationCurrency ?? "ARS")}</li>;
                  })}</ul><p className="mt-2 text-xs text-muted-foreground">Sólo usa saldo firme; revisá cada importe antes de confirmar.</p></div>}
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-3 text-sm text-muted-foreground" aria-label="Efecto del movimiento">
                  <p className="font-medium text-foreground">Efecto estimado</p>
                  <p className="mt-1">{getImpactSummary()}</p>
                </div>
                {savedLocally && <p role="status" className="text-sm text-primary">Movimiento guardado localmente; se sincroniza al volver internet.</p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button type="button" variant="outline" disabled={saving} className="h-11 rounded-xl" onClick={() => { setError(null); setStep("edit"); setPendingCommand(null); setReviewCurrency(null); setReviewDestinationCurrency(null); setSavedLocally(false); }}>Volver a editar</Button>
                  <Button type="button" disabled={saving || savedLocally} className="h-11 rounded-xl" onClick={() => { if (pendingCommand) void send(pendingCommand); }}>{saving ? "Registrando…" : savedLocally ? "Guardado pendiente" : "Confirmar y registrar"}</Button>
                </div>
              </section>
            ) : (
            <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-primary">Paso 1 de 2</p>
                  <h2 className="mt-1 text-lg font-semibold">¿Cuánto fue?</h2>
                </div>
                <p className="text-right text-xs text-muted-foreground">Elegí el tipo y revisá<br />los datos antes de confirmar.</p>
              </div>
              <div className="sm:col-span-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="movement-amount" className="text-muted-foreground">Monto{amountCurrency ? ` (${amountCurrency})` : ""}</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-primary">$</span>
                    <Input id="movement-amount" aria-label="Monto" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" required className="h-16 rounded-2xl border-0 bg-transparent pl-10 text-4xl font-semibold tracking-tight tabular-nums shadow-none focus-visible:ring-2 focus-visible:ring-ring/50" />
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2 space-y-2">
                <Label>Tipo de movimiento</Label>
                <div role="group" aria-label="Tipo de movimiento" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(Object.keys(typeLabels) as MovementFormType[]).map((value) => {
                    const Icon = typeIcons[value];
                    return <button key={value} type="button" aria-pressed={type === value} onClick={() => changeType(value)} className={`flex min-h-12 min-w-0 items-center gap-2 rounded-xl border px-3 text-left text-sm leading-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${type === value ? "border-primary bg-primary/10 text-foreground" : "border-border bg-background/40 text-muted-foreground hover:border-ring"}`}>
                      <Icon aria-hidden="true" className={`size-4 shrink-0 ${type === value ? "text-primary" : ""}`} />
                      <span>{typeLabels[value]}</span>
                    </button>;
                  })}
                </div>
                <p className="text-xs text-muted-foreground">{type === "income" ? "El ingreso se registra en una cuenta real." : type === "contact_expense" ? "Registra el consumo propio y la deuda pendiente con el contacto." : type === "transfer" ? "Mueve dinero entre cuentas; el cambio de moneda muestra el destino antes de confirmar." : type === "credit_payment" ? "Permite pagar una tarjeta desde una cuenta de la misma moneda." : "Registra un gasto de cuenta o tarjeta, con categoría y recupero opcionales."}</p>
              </div>

              {type === "expense" && accountSelect("Cuenta", accountFromId, setAccountFromId, accountChoices)}
              {type === "transfer" && accountSelect("Cuenta origen", accountFromId, setAccountFromId, realAccounts)}
              {type === "credit_payment" && accountSelect("Pagás desde", accountFromId, setAccountFromId, realAccounts)}
              {type === "income" && accountSelect("Cuenta destino", accountToId, setAccountToId, realAccounts)}
              {type === "transfer" && accountSelect("Cuenta destino", accountToId, setAccountToId, realAccounts)}
              {type === "credit_payment" && accountSelect("Tarjeta", accountToId, setAccountToId, cardAccounts)}
              {type === "expense" && bucketSelect(from?.type === "credit_card" || sharedExpense ? "Categoría" : "Categoría (opcional)", from?.type !== "credit_card" && !sharedExpense)}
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
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-shared-with">A recuperar de (opcional)</Label><Input id="movement-shared-with" value={sharedWith} onChange={(event) => setSharedWith(event.target.value)} placeholder="Nombre o referencia" /><p className="text-xs text-muted-foreground">Indicá quién te debe para llevar el recupero pendiente.</p></div>
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-own-share">Mi parte</Label><Input id="movement-own-share" aria-label="Mi parte" inputMode="decimal" value={myShare} onChange={(event) => setMyShare(event.target.value)} placeholder={amount || "0"} required /></div>
                </div>}
                {sharedExpense && amount && myShare && (() => {
                  try { return money(amount).gt(money(myShare)) ? <p className="text-sm text-primary">{sharedWith.trim() ? "A recuperar" : "Parte restante"}: {formatCurrency(money(amount).minus(money(myShare)).toString(), from?.currency ?? "ARS")}</p> : null; } catch { return null; }
                })()}
              </div>}

              {fxRequired && <div className="flex flex-col gap-2">
                <Label htmlFor="movement-rate">Cotización (pesos por dólar)</Label>
                <Input id="movement-rate" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} placeholder={options.fxRateUsdArs || "1300"} required={!options.fxRateUsdArs && !amountReceived} />
              </div>}

              {isCrossCurrencyTransfer && <div className="space-y-2 text-sm"><Label htmlFor="movement-received">Recibido neto ({to?.currency}, opcional)</Label><Input id="movement-received" aria-describedby="movement-received-hint" inputMode="decimal" value={amountReceived} onChange={event => setAmountReceived(event.target.value)} /><p id="movement-received-hint" className="text-xs text-muted-foreground">Si lo ingresás, determina el cambio efectivo en lugar de la cotización de referencia.</p></div>}
              {fxPreview && from && to && <div className="sm:col-span-2"><FxSelectionEditor exchange={{ ...fxPreview, currencyFrom: from.currency, currencyTo: to.currency }} buckets={options.buckets} selections={allocationSelections} onChange={setAllocationSelections} toAssign={options.toAssign} /></div>}

              <details className="sm:col-span-2 rounded-xl border border-border bg-background/30 p-3">
                <summary className="cursor-pointer text-sm font-medium">Más detalles <span className="font-normal text-muted-foreground">· fecha y descripción</span></summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-date">Fecha</Label><Input id="movement-date" type="date" value={occurredDate} onChange={(event) => setOccurredDate(event.target.value)} /></div>
                  <div className="flex flex-col gap-2"><Label htmlFor="movement-description">Descripción (opcional)</Label><Input id="movement-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Café, alquiler, sueldo…" /></div>
                </div>
              </details>
              {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
              <Button type="submit" disabled={saving} className="h-11 w-full rounded-xl sm:col-span-2 sm:w-fit">Revisar movimiento</Button>
            </form>
            )}
          </CardContent>
        </Card>
      </div>
      <aside className="rounded-xl border border-input bg-background/30 p-4 text-sm" aria-label="Efecto del movimiento">
        <h2 className="font-medium">Efecto estimado</h2>
        {type === "contact_expense" ? <p className="mt-2 text-muted-foreground">No modifica tus cuentas reales; registra tu consumo y la deuda pendiente con el contacto.</p>
          : type === "expense" && sharedExpense ? <p className="mt-2 text-muted-foreground">Registra el gasto y el importe pendiente de recuperar.</p>
          : type === "credit_payment" ? <p className="mt-2 text-muted-foreground">Registra el pago desde la cuenta elegida. Si falta reserva, queda un déficit presupuestario visible.</p>
            : isCrossCurrencyTransfer ? <>
              <p className="mt-2 text-muted-foreground">Cambio {from.currency} → {to.currency}. Esta vista previa usa la cotización que se enviará para registrar el cambio.</p>
              {fxPreview && <div role="status" aria-label="Vista previa del cambio" className="mt-3 space-y-1 rounded-lg border border-input p-3 tabular-nums">
                <p>Monto origen: {money(fxPreview.amountFrom).toFixed(4)} {from.currency}</p>
                <p>Cotización aplicada: 1 USD = {(from.currency === "USD" ? money(fxPreview.amountTo).div(fxPreview.amountFrom) : money(fxPreview.amountFrom).div(fxPreview.amountTo)).toFixed(4)} ARS</p>
                <p className="font-medium">Monto destino: {money(fxPreview.amountTo).toFixed(4)} {to.currency}</p>
              </div>}
              {fxPreviewError && <p role="status" className="mt-3 text-muted-foreground">{fxPreviewError}</p>}
            </>
              : type === "income" ? <p className="mt-2 text-muted-foreground">Aumenta el saldo real de {to?.name ?? "la cuenta destino"}; se refleja en Para asignar.</p>
                : <p className="mt-2 text-muted-foreground">El movimiento afecta {from?.name ?? "la cuenta elegida"}{bucket ? ` y ${bucket.name}` : ""}. Revisá el importe y la cuenta antes de confirmar.</p>}
      </aside>
    </div>
  );
}
