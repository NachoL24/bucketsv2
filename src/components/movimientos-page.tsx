"use client";

import { webFeatures } from "@/features/shared/client";
import { RuleReview } from "@/features/rules/review";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { money } from "@/lib/money";
import { isCapacitorClient, shouldQueueOffline } from "@/lib/offline/submit";
import { IndexedDbOutboxRepository, type OfflineMovementPayload, type OutboxEntry } from "@/lib/offline/outbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { suggestBucketExchanges } from "@/lib/exchange-buckets";

type MovementType =
  | "income"
  | "expense"
  | "transfer"
  | "exchange"
  | "bucket_exchange"
  | "credit_expense"
  | "credit_payment"
  | "contact_expense";

// Tipos que el usuario PUEDE cargar a mano (alimentan el dropdown). `adjustment`
// NO está acá: se crea solo desde flujos de cuenta (saldo inicial / ajustar saldo).
// `exchange` y `credit_expense` tampoco: se originan desde `transfer` (cross-moneda)
// y `expense` (cuenta = tarjeta) respectivamente — transparente para el usuario.
const SELECTABLE_TYPES: MovementType[] = [
  "income",
  "expense",
  "contact_expense",
  "transfer",
  "credit_payment",
];

const SELECTABLE_TYPE_LABELS: Record<MovementType, string> = {
  income: "Ingreso",
  expense: "Gasto",
  transfer: "Transferencia / Cambio",
  exchange: "Cambio de moneda",
  bucket_exchange: "Conversión de sobre",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
  contact_expense: "Pagó un contacto",
};

// Labels para MOSTRAR en el historial. Incluye los que no son cargables pero sí
// aparecen listados (adjustment, exchange, credit_expense).
const MOVEMENT_LABELS: Record<string, string> = {
  ...SELECTABLE_TYPE_LABELS,
  adjustment: "Ajuste de saldo",
  bucket_transfer: "Transferencia de sobre",
};

const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function recoveryRequestKey(id: string, amount: string, accountId: string) {
  return `buckets-recovery-request:${JSON.stringify([id, money(amount).toString(), accountId])}`;
}

export function MovimientosPage({ dedicated = false }: { dedicated?: boolean }) {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();
  const recent = api.movement.list.useQuery();
  const recoveries = api.recovery.list.useQuery();
  const contacts = api.contact.list.useQuery();
  const recurringRules = api.recurrentRule.list.useQuery();
  const recurringReminders = api.recurrentRule.listReminders.useQuery({ status: "pending" });

  const [ruleReview, setRuleReview] = useState<{ input: Parameters<typeof webFeatures.rulesPreview>[0]; decision: Awaited<ReturnType<typeof webFeatures.rulesPreview>> } | null>(null);
  const [type, setType] = useState<MovementType>("expense");
  const [accountFromId, setAccountFromId] = useState("");
  const [accountToId, setAccountToId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [occurredDate, setOccurredDate] = useState(() =>
    new Date().toLocaleDateString("en-CA"),
  );
  const [myShare, setMyShare] = useState("");
  const [sharedExpense, setSharedExpense] = useState(false);
  const [sharedWith, setSharedWith] = useState("");
  const [contactId, setContactId] = useState("");
  const [recoveryAmounts, setRecoveryAmounts] = useState<Record<string, string>>({});
  const [recoveryAccounts, setRecoveryAccounts] = useState<Record<string, string>>({});
  const recoveryRequestIds = useRef(new Map<string, string>());
  const [rate, setRate] = useState("");
  const [convertMatchedBuckets, setConvertMatchedBuckets] = useState(true);
  const [pendingOffline, setPendingOffline] = useState<OutboxEntry[]>([]);
  const [createMode, setCreateMode] = useState(dedicated);
  const [activeTab, setActiveTab] = useState<"movements" | "recurring">("movements");

  useEffect(() => {
    const selectedType = new URLSearchParams(window.location.search).get("type") ?? new URLSearchParams(window.location.search).get("new");
    if (selectedType === "income" || selectedType === "expense" || selectedType === "transfer") {
      setType(selectedType);
      setCreateMode(true);
    }
  }, []);

  useEffect(() => {
    if (!isCapacitorClient()) return;
    const outbox = new IndexedDbOutboxRepository();
    const refresh = () => void outbox.pending().then(setPendingOffline);
    refresh();
    window.addEventListener("online", refresh);
    const interval = window.setInterval(refresh, 1500);
    return () => {
      window.removeEventListener("online", refresh);
      window.clearInterval(interval);
    };
  }, []);

  const create = api.movement.create.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      setAmount("");
      setMyShare("");
      setSharedExpense(false);
      setSharedWith("");
      setContactId("");
      setRate("");
      setDescription("");
      toast.success("Movimiento cargado");
    },
    onError: () => {},
  });

  const outbox = new IndexedDbOutboxRepository();
  type CreateInput = Parameters<typeof create.mutate>[0];

  async function submit(input: CreateInput) {
    const clientMutationId = crypto.randomUUID();
    const payload = {
      ...input,
      clientMutationId,
    } as CreateInput;
    const isOnline = typeof navigator === "undefined" || navigator.onLine;

    if (shouldQueueOffline({ isCapacitor: isCapacitorClient(), online: isOnline, message: "" })) {
      await outbox.enqueue({
        clientMutationId,
        payload: payload as unknown as OfflineMovementPayload,
        createdAt: new Date().toISOString(),
      });
      toast.success("Guardado localmente; se sincroniza al volver internet.");
      return;
    }

    try {
      await create.mutateAsync(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error de red";
      if (shouldQueueOffline({ isCapacitor: isCapacitorClient(), online: isOnline, message })) {
        await outbox.enqueue({
          clientMutationId,
          payload: payload as unknown as OfflineMovementPayload,
          createdAt: new Date().toISOString(),
        });
        toast.success("Guardado localmente; se sincroniza al volver internet.");
        return;
      }
      if (message.includes("Regla pendiente de revisión")) {
        try { setRuleReview({ input: payload, decision: await webFeatures.rulesPreview(payload) }); } catch { toast.error(message); }
        return;
      }
      toast.error(message);
    }
  }

  async function finishRuleReview(bypass: boolean) {
    if (!ruleReview) return;
    try {
      const payload = ruleReview.input as CreateInput;
      await create.mutateAsync({ ...payload, ...(bypass ? { ruleMode: "bypass" as const } : { confirmedRuleId: ruleReview.decision.chosen?.id, confirmedRuleVersion: ruleReview.decision.chosen?.version }) });
      if (payload.clientMutationId) { try { await outbox.markSynced(payload.clientMutationId); } catch { /* Online commands need not exist in the outbox. */ } }
      setRuleReview(null);
    } catch (err) { toast.error(err instanceof Error ? err.message : "No se pudo registrar."); }
  }

  const del = api.movement.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      toast.success("Movimiento borrado");
    },
    onError: (e) => toast.error(e.message),
  });

  const recover = api.recovery.settle.useMutation({
    onSuccess: async (result, variables) => {
      const requestKey = recoveryRequestKey(variables.recoveryId, variables.amount, variables.accountToId);
      recoveryRequestIds.current.delete(requestKey);
      sessionStorage.removeItem(requestKey);
      await Promise.all([
        utils.recovery.list.invalidate(),
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
        utils.bucket.detail.invalidate(),
        utils.account.detail.invalidate(),
        utils.contact.list.invalidate(),
        utils.contact.detail.invalidate(),
      ]);
      setRecoveryAmounts({});
      setRecoveryAccounts({});
      toast.success(result.allocationReason === "missing_fx"
        ? "Cobro registrado en Para asignar. Falta la cotización para calcular la reserva de tarjeta."
        : result.paymentBucketId
          ? `Cobro registrado: ${formatCurrency(result.reservedAmount, result.currency)} reservados; ${formatCurrency(result.unallocatedAmount, result.currency)} en Para asignar.`
          : "Recuperación registrada", { position: "top-right" });
    },
    onError: (e) => toast.error(e.message),
  });

  function registerRecovery(recoveryId: string, amount: string, accountToId: string) {
    try {
      const requestKey = recoveryRequestKey(recoveryId, amount, accountToId);
      const clientMutationId = recoveryRequestIds.current.get(requestKey)
        ?? sessionStorage.getItem(requestKey) ?? crypto.randomUUID();
      recoveryRequestIds.current.set(requestKey, clientMutationId);
      sessionStorage.setItem(requestKey, clientMutationId);
      recover.mutate({ recoveryId, amount, accountToId, clientMutationId });
    } catch {
      toast.error("No se pudo preparar el cobro. Revisá el importe y volvé a intentar.");
    }
  }

  const accounts = overview.data?.accounts ?? [];
  const buckets = overview.data?.buckets ?? [];
  const realAccounts = accounts.filter((a) => a.type !== "credit_card");
  const cardAccounts = accounts.filter((a) => a.type === "credit_card");
  const assignableBuckets = buckets.filter((b) => !b.isPaymentBucket);

  // Derivados para gasto unificado
  const fxRef = overview.data?.fxRateUsdArs ?? "";
  const spendAccount = accounts.find((a) => a.id === accountFromId);
  const spendBucket = buckets.find((b) => b.id === bucketId);
  const crossCurrency =
    !!spendAccount && !!spendBucket && spendAccount.currency !== spendBucket.currency;

  // Derivados para transferencia cross-moneda
  const transferFrom = accounts.find((a) => a.id === accountFromId);
  const transferTo = accounts.find((a) => a.id === accountToId);
  const transferCross =
    type === "transfer" &&
    !!transferFrom &&
    !!transferTo &&
    transferFrom.currency !== transferTo.currency;
  const bucketExchangeSuggestions = (() => {
    try {
      if (!transferCross || !transferFrom || !transferTo || !amount.trim()) return [];
      const exchangeRate = rate.trim() || fxRef;
      if (!exchangeRate || !money(amount).gt(0) || !money(exchangeRate).gt(0)) return [];
      const amountTo = transferFrom.currency === "USD"
        ? money(amount).times(money(exchangeRate)).toString()
        : money(amount).div(money(exchangeRate)).toDecimalPlaces(4).toString();
      return suggestBucketExchanges(
        buckets.map((bucket) => ({
          id: bucket.id,
          name: bucket.name,
          currency: bucket.currency,
          firm: bucket.firm,
          isPaymentBucket: bucket.isPaymentBucket,
        })),
        transferFrom.currency,
        amount,
        amountTo,
      );
    } catch {
      return [];
    }
  })();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const desc = description.trim() || undefined;
    // Mediodía local para evitar corrimientos de día por timezone.
    const occurredAt = occurredDate
      ? new Date(`${occurredDate}T12:00:00`).toISOString()
      : undefined;
    try {
      switch (type) {
        case "income":
          submit({ type, accountToId, amountTo: amount, occurredAt, description: desc });
          break;
        case "expense": {
          const shared = {
            bucketAmount: myShare.trim() || undefined,
            sharedWith: sharedExpense ? (sharedWith.trim() || undefined) : undefined,
            rate: crossCurrency ? (rate.trim() || fxRef || undefined) : undefined,
            occurredAt,
            description: desc,
          };
          if (spendAccount?.type === "credit_card") {
            // Gasto con tarjeta: transparente para el usuario, se envía como credit_expense.
            submit({
              type: "credit_expense",
              accountToId: accountFromId,
              bucketId,
              amountTo: amount,
              ...shared,
            });
          } else {
            submit({
              type: "expense",
              accountFromId,
              amountFrom: amount,
              bucketId: bucketId || undefined,
              ...shared,
            });
          }
          break;
        }
        case "contact_expense":
          submit({ type, contactId, bucketId, amount, bucketAmount: myShare, occurredAt, description: desc });
          break;
        case "transfer": {
          const from = accounts.find((a) => a.id === accountFromId);
          const to = accounts.find((a) => a.id === accountToId);
          if (from && to && from.currency !== to.currency) {
            // Cross-moneda: se envía como exchange con amountTo derivado.
            const r = rate.trim() || fxRef;
            if (!r) {
              toast.error("Poné la cotización (pesos por dólar).");
              return;
            }
            // USD→ARS multiplica, ARS→USD divide.
            const computedAmountTo =
              from.currency === "USD"
                ? money(amount).times(money(r)).toString()
                : money(amount).div(money(r)).toDecimalPlaces(4).toString();
            submit({
              type: "exchange",
              accountFromId,
              accountToId,
              amountFrom: amount,
              amountTo: computedAmountTo,
              bucketConversions: convertMatchedBuckets ? bucketExchangeSuggestions : [],
              occurredAt,
              description: desc,
            });
          } else {
            submit({ type: "transfer", accountFromId, accountToId, amount, occurredAt, description: desc });
          }
          break;
        }
        case "credit_payment":
          submit({ type, accountFromId, accountToId, amount, occurredAt, description: desc });
          break;
      }
    } catch {
      toast.error("Revisá los datos del movimiento.");
    }
  }

  const accountSelect = (
    value: string,
    onChange: (v: string) => void,
    list: typeof accounts,
    label: string,
  ) => (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <select
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
      >
        <option value="" disabled>
          Elegí una cuenta
        </option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} ({a.currency})
          </option>
        ))}
      </select>
    </div>
  );

  const bucketSelect = (
    value: string,
    onChange: (v: string) => void,
    list: typeof buckets,
    label: string,
    optional = false,
  ) => (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <select
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={!optional}
      >
        <option value="">{optional ? "Sin categoría" : "Elegí una categoría"}</option>
        {list.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} ({b.currency})
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      {ruleReview && <RuleReview decision={ruleReview.decision} onApply={() => void finishRuleReview(false)} onBypass={() => void finishRuleReview(true)} onCancel={() => setRuleReview(null)} />}

      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-primary">{createMode ? "Nueva carga" : "Registro financiero"}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{createMode ? SELECTABLE_TYPE_LABELS[type] : "Movimientos"}</h1>
        </div>
        {createMode ? <Link href={dedicated ? "/" : "/movimientos"} className="rounded-xl border border-input px-3 py-2 text-sm text-muted-foreground">Volver</Link> : <Link href="/contactos" className="rounded-xl border border-input px-3 py-2 text-sm text-muted-foreground md:hidden">Contactos</Link>}
      </div>

      {!createMode && (
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-input bg-background/30 p-1" role="tablist" aria-label="Movimientos y recurrentes">
          <button type="button" role="tab" aria-selected={activeTab === "movements"} onClick={() => setActiveTab("movements")} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${activeTab === "movements" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>Movimientos</button>
          <button type="button" role="tab" aria-selected={activeTab === "recurring"} onClick={() => setActiveTab("recurring")} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${activeTab === "recurring" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>Recurrentes</button>
        </div>
      )}

      {createMode && (accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Creá al menos una cuenta antes de cargar movimientos.
        </p>
      ) : (
        <Card className="glass-panel">
          <CardContent className="p-4 sm:p-6">
            <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
              <div className="order-first flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="amount" className="text-sm text-muted-foreground">Monto</Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-primary">$</span>
                  <Input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" required className="h-16 rounded-2xl pl-10 text-3xl font-semibold tracking-tight tabular-nums" />
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label className="text-sm text-muted-foreground">Tipo de movimiento</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Tipo de movimiento">
                  {SELECTABLE_TYPES.map((t) => (
                    <button key={t} type="button" onClick={() => setType(t)} className={`min-h-11 rounded-xl border px-3 text-sm font-medium transition ${type === t ? "border-primary/60 bg-primary/15 text-primary shadow-sm" : "border-input bg-background/30 text-muted-foreground hover:bg-muted"}`} aria-pressed={type === t}>{SELECTABLE_TYPE_LABELS[t]}</button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="fecha" className="text-sm text-muted-foreground">Fecha</Label>
                <Input
                  id="fecha"
                  type="date"
                  value={occurredDate}
                  onChange={(e) => setOccurredDate(e.target.value)}
                />
              </div>

              {/* Cuenta origen / "Cuenta" según el tipo */}
              {type === "expense" &&
                accountSelect(accountFromId, setAccountFromId, accounts, "Cuenta")}
              {type === "transfer" &&
                accountSelect(accountFromId, setAccountFromId, realAccounts, "Cuenta origen")}
              {type === "credit_payment" &&
                accountSelect(accountFromId, setAccountFromId, realAccounts, "Pagás desde")}

              {/* Cuenta destino / tarjeta */}
              {type === "income" &&
                accountSelect(accountToId, setAccountToId, realAccounts, "Cuenta destino")}
              {type === "transfer" &&
                accountSelect(accountToId, setAccountToId, realAccounts, "Cuenta destino")}
              {type === "credit_payment" &&
                accountSelect(accountToId, setAccountToId, cardAccounts, "Tarjeta")}

              {/* Categoría del gasto (obligatoria si cuenta es tarjeta) */}
              {type === "expense" &&
                bucketSelect(
                  bucketId,
                  setBucketId,
                  assignableBuckets,
                  spendAccount?.type === "credit_card" ? "Categoría" : "Categoría (opcional)",
                  spendAccount?.type !== "credit_card",
                )}

              {type === "contact_expense" && (
                <>
                  <div className="flex flex-col gap-2"><Label htmlFor="contact">Pagó</Label><select id="contact" aria-label="Contacto que pagó" className={selectClass} value={contactId} onChange={(e) => setContactId(e.target.value)} required><option value="">Elegí un contacto</option>{(contacts.data ?? []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</select></div>
                  {bucketSelect(bucketId, setBucketId, assignableBuckets, "Categoría")}
                  <div className="flex flex-col gap-2"><Label htmlFor="myshare">Mi parte</Label><Input id="myshare" inputMode="decimal" value={myShare} onChange={(e) => setMyShare(e.target.value)} placeholder={amount || "0"} required /></div>
                  <p className="text-sm text-muted-foreground sm:col-span-2">No mueve tus cuentas reales: descuenta sólo tu parte del bucket y registra que le debés al contacto.</p>
                </>
              )}

              {type === "expense" && (
                <div className="flex flex-col gap-3 sm:col-span-2">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-input bg-background/30 px-3 text-sm">
                    <input
                      type="checkbox"
                      checked={sharedExpense}
                      onChange={(e) => {
                        setSharedExpense(e.target.checked);
                        if (!e.target.checked) setSharedWith("");
                      }}
                      className="size-4 accent-primary"
                    />
                    <span>Es un gasto compartido</span>
                  </label>
                  {sharedExpense && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="shared-with" className="text-sm text-muted-foreground">A recuperar de</Label>
                        <Input id="shared-with" value={sharedWith} onChange={(e) => setSharedWith(e.target.value)} placeholder="Nombre o referencia" required />
                      </div>
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="myshare" className="text-sm text-muted-foreground">Mi parte</Label>
                        <Input id="myshare" inputMode="decimal" value={myShare} onChange={(e) => setMyShare(e.target.value)} placeholder={amount || "0"} required />
                      </div>
                    </div>
                  )}
                  {sharedExpense && amount && myShare && money(amount).gt(money(myShare)) && (
                    <p className="text-sm text-primary">A recuperar: {formatCurrency(money(amount).minus(money(myShare)).toString(), spendAccount?.currency ?? "ARS")}</p>
                  )}
                </div>
              )}

              {/* Cotización ARS/USD — gasto cross-moneda o transferencia cross */}
              {((type === "expense" && crossCurrency) || transferCross) && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="rate">Cotización (pesos por dólar)</Label>
                  <Input
                    id="rate"
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    placeholder={fxRef || "1300"}
                    required={!fxRef}
                  />
                </div>
              )}

              {transferCross && bucketExchangeSuggestions.length > 0 && (
                <div className="flex flex-col gap-3 rounded-xl border border-input bg-background/30 p-3 sm:col-span-2">
                  <label className="flex cursor-pointer items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={convertMatchedBuckets}
                      onChange={(e) => setConvertMatchedBuckets(e.target.checked)}
                      className="size-4 accent-primary"
                    />
                    <span>Proponer conversión de sobres con el mismo nombre</span>
                  </label>
                  {convertMatchedBuckets && (
                    <>
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        {bucketExchangeSuggestions.map((suggestion) => (
                          <li key={`${suggestion.bucketFromId}-${suggestion.bucketToId}`}>
                            {suggestion.bucketName}: {formatCurrency(suggestion.amountFrom, transferFrom?.currency ?? "USD")} → {formatCurrency(suggestion.amountTo, transferTo?.currency ?? "ARS")}
                          </li>
                        ))}
                      </ul>
                      <p className="text-xs text-muted-foreground">Solo usa saldo firme del sobre de origen; no toca reservas en otra moneda ni sobres de pago de tarjeta. Confirmás al cargar el cambio.</p>
                    </>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="desc" className="text-sm text-muted-foreground">Descripción (opcional)</Label>
                <Input
                  id="desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Café, alquiler, sueldo..."
                />
              </div>

              <Button type="submit" disabled={create.isPending} className="h-11 w-full rounded-xl sm:col-span-2 sm:w-fit">
                {create.isPending ? "Cargando..." : "Cargar movimiento"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ))}

      {!dedicated && activeTab === "movements" && recoveries.data && recoveries.data.length > 0 && (
        <section className="space-y-3" aria-label="Dinero a recuperar">
          <div>
            <h2 className="text-base font-semibold">A recuperar</h2>
            <p className="text-sm text-muted-foreground">Registrá cuando te devuelvan dinero de un gasto compartido.</p>
          </div>
          {recoveries.data.map((recovery) => {
            const amount = recovery.amount.toString();
            const currency = recovery.currency;
            const realAccountsForRecovery = realAccounts.filter((account) => account.currency === currency);
            const selectedAccount = recoveryAccounts[recovery.id] ?? "";
            const enteredAmount = recoveryAmounts[recovery.id] ?? amount;
            return (
              <Card key={recovery.id} className="glass-panel">
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{recovery.movement.sharedWith ?? "Gasto compartido"}</p>
                      <p className="text-xs text-muted-foreground">{recovery.movement.description || "Sin descripción"}</p>
                    </div>
                    <p className="shrink-0 font-semibold tabular-nums text-primary">Pendiente {formatCurrency(amount, currency)}</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor={`recovery-amount-${recovery.id}`}>Importe recibido</Label>
                      <Input id={`recovery-amount-${recovery.id}`} inputMode="decimal" value={enteredAmount} onChange={(e) => setRecoveryAmounts((current) => ({ ...current, [recovery.id]: e.target.value }))} />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor={`recovery-account-${recovery.id}`}>Ingresó en</Label>
                      <select id={`recovery-account-${recovery.id}`} className={selectClass} value={selectedAccount} onChange={(e) => setRecoveryAccounts((current) => ({ ...current, [recovery.id]: e.target.value }))}>
                        <option value="">Elegí una cuenta</option>
                        {realAccountsForRecovery.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
                      </select>
                    </div>
                    <Button type="button" disabled={recover.isPending || !selectedAccount || !enteredAmount} onClick={() => registerRecovery(recovery.id, enteredAmount, selectedAccount)}>Registrar cobro</Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>
      )}

      {!dedicated && activeTab === "recurring" && (
        <section className="space-y-3" aria-label="Reglas recurrentes y pendientes">
          <div className="flex items-center justify-between gap-3">
            <div><h2 className="text-base font-semibold">Reglas activas</h2><p className="text-sm text-muted-foreground">Pagos y movimientos programados.</p></div>
            <Link href="/recurrentes?new=1" className="rounded-xl border border-input px-3 py-2 text-sm text-primary">Nueva regla</Link>
          </div>
          {(recurringRules.data ?? []).filter((rule) => rule.active).map((rule) => (
            <Card key={rule.id} className="glass-panel"><CardContent className="flex items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="truncate font-medium">{rule.name}</p><p className="text-sm text-muted-foreground">{formatCurrency(rule.amountExpected.toString(), rule.currency)} · {rule.frequency === "monthly" ? `día ${rule.dayOfMonth}` : "semanal"}</p></div><span className="text-xs text-emerald-400">Activa</span></CardContent></Card>
          ))}
          {recurringRules.data?.filter((rule) => rule.active).length === 0 && <p className="text-sm text-muted-foreground">No tenés reglas activas.</p>}
          <div className="pt-3"><h2 className="text-base font-semibold">Pendientes</h2><p className="text-sm text-muted-foreground">Movimientos esperando confirmación.</p></div>
          {(recurringReminders.data ?? []).map((reminder) => <Card key={reminder.id} className="border-primary/30 bg-primary/5"><CardContent className="flex items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="truncate font-medium">{reminder.description}</p><p className="text-sm text-muted-foreground">{formatCurrency(reminder.amountExpected.toString(), reminder.currency)}</p></div><span className="text-xs text-primary">Pendiente</span></CardContent></Card>)}
          {recurringReminders.data?.length === 0 && <p className="text-sm text-muted-foreground">No tenés pendientes.</p>}
        </section>
      )}

      {!dedicated && activeTab === "movements" && <div className="flex flex-col gap-2">
        {pendingOffline.length > 0 && (
          <section className="space-y-2" aria-label="Movimientos pendientes de sincronización">
            <h2 className="text-sm font-medium text-primary">Pendientes de sincronización</h2>
            {pendingOffline.map((entry) => {
              const payload = entry.payload;
              const amount = [payload.amountTo, payload.amountFrom, payload.amount]
                .find((value): value is string => typeof value === "string");
              const accountId = [payload.accountToId, payload.accountFromId]
                .find((value): value is string => typeof value === "string");
              const currency = accounts.find((account) => account.id === accountId)?.currency;
              const occurredAt = typeof payload.occurredAt === "string" ? payload.occurredAt : entry.createdAt;
              const status = entry.status === "failed" ? "Error; se reintentará" : "Pendiente";
              return (
                <Card key={entry.clientMutationId} className="glass-panel border-primary/40">
                  <CardContent className="grid gap-2 p-4 sm:flex sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">
                        {MOVEMENT_LABELS[payload.type] ?? payload.type}
                        {typeof payload.description === "string" ? ` · ${payload.description}` : ""}
                      </p>
                      {entry.lastError?.includes("Regla pendiente de revisión") && <button type="button" onClick={() => void webFeatures.rulesPreview(payload).then((decision) => setRuleReview({ input: payload, decision })).catch(() => toast.error("Conectate para revisar la regla."))}>Revisar regla pendiente</button>}
                      <p className="text-xs text-primary">{status} · {new Date(occurredAt).toLocaleDateString("es-AR")}</p>
                    </div>
                    {amount && (
                      <p className="shrink-0 text-sm font-semibold tabular-nums">
                        {currency ? formatCurrency(amount, currency) : amount}
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </section>
        )}

        <div className="flex justify-between"><h2 className="text-sm font-medium text-muted-foreground">Últimos movimientos</h2><Link href="/historial" className="text-sm text-primary underline">Buscar y exportar historial</Link></div>
        {(recent.data ?? []).length === 0 && pendingOffline.length === 0 && (
          <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>
        )}
        {(recent.data ?? []).map((m) => {
          const amt = m.amountTo ?? m.amountFrom;
          const cur = m.currencyTo ?? m.currencyFrom;
          return (
            <Card key={m.id} className="glass-panel">
              <CardContent className="grid gap-3 p-4 sm:flex sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">
                    {MOVEMENT_LABELS[m.type] ?? m.type}
                    {m.description ? ` · ${m.description}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  {amt && cur && (
                    <div className="text-right">
                      <p className="text-sm tabular-nums">{formatCurrency(amt, cur)}</p>
                      {m.aRecuperar && (
                        <p className="text-xs text-primary">Parte a cargo del contacto: {formatCurrency(m.aRecuperar, cur)}</p>
                      )}
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={del.isPending}
                    onClick={() => del.mutate({ id: m.id })}
                  >
                    Borrar
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>}
    </div>
  );
}
