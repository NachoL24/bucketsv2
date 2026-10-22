import { RecoveryCancellation, type CancellationInput } from "@/features/recoveries/cancellation";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { formatCurrency } from "@/lib/format";
import { money } from "@/lib/money";

type Currency = "ARS" | "USD";
type Frequency = "monthly" | "weekly";
type AccountOption = { id: string; name: string; currency: Currency; type: string };
type BucketOption = { id: string; name: string; currency: Currency; isPaymentBucket: boolean };
type Rule = {
  id: string;
  name: string;
  amountExpected: string | { toString(): string };
  currency: Currency;
  accountId: string;
  bucketId: string;
  frequency: Frequency;
  dayOfMonth: number | null;
  dayOfWeek: number | null;
  active: boolean;
  nextRunAt: Date | string;
};
type Reminder = {
  id: string;
  description: string;
  amountExpected: string | { toString(): string };
  currency: Currency;
  scheduledFor: Date | string;
  status: "pending" | "confirmed" | "skipped";
};
type RecurringRuleInput = {
  name: string;
  amountExpected: string;
  currency: Currency;
  accountId: string;
  bucketId: string;
} & ({ frequency: "monthly"; dayOfMonth: number } | { frequency: "weekly"; dayOfWeek: number });
type Recovery = {
  id: string;
  amount: string | { toString(): string };
  currency: Currency;
  settlementMovement?: { description: string | null } | null;
  movement: { sharedWith: string | null; description: string | null };
};
type RecoveryResult = {
  remaining: string;
  settledAmount: string;
  currency: string;
  paymentBucketId: string | null;
  reservedAmount: string;
  unallocatedAmount: string;
  allocationReason: "cash_expense" | "card_unavailable" | "card_paid" | "missing_fx" | "reserved" | "already_covered";
};

export type NativeRecurringClient = {
  recurrentRuleList(input: Record<string, never>): Promise<Rule[]>;
  recurrentRuleListReminders(input: { status?: "pending" | "confirmed" | "skipped" }): Promise<Reminder[]>;
  recurrentRuleCreate(input: RecurringRuleInput): Promise<unknown>;
  recurrentRuleUpdate(input: RecurringRuleInput & { id: string; active?: boolean }): Promise<unknown>;
  recurrentRuleArchive(input: { id: string }): Promise<unknown>;
  recurrentRuleConfirmReminder(input: { id: string; amount?: string }): Promise<unknown>;
  recurrentRuleSkipReminder(input: { id: string }): Promise<unknown>;
};

export type NativeRecoveryClient = {
  recoveryCancel(input: CancellationInput): Promise<unknown>;
  recoveryList(input: { status?: "open" | "settled" | "cancelled" }): Promise<Recovery[]>;
  recoverySettle(input: { recoveryId: string; amount: string; accountToId: string; description?: string; clientMutationId: string }): Promise<RecoveryResult>;
};

const weekDays = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const inputClass = "min-h-11 w-full rounded-xl border bg-background px-3 text-base";
const buttonClass = "min-h-11 rounded-xl border px-3";
const primaryClass = "min-h-11 rounded-xl bg-primary px-4 text-primary-foreground";

function dateLabel(date: Date | string) {
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date));
}

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function NativeRecurringWorkspace({
  client,
  accounts,
  buckets,
  onRefresh,
}: {
  client: NativeRecurringClient;
  accounts: AccountOption[];
  buckets: BucketOption[];
  onRefresh?: () => void;
}) {
  const identity = useRef({ client, generation: 0 });
  if (identity.current.client !== client) {
    identity.current = { client, generation: identity.current.generation + 1 };
  }
  const generation = identity.current.generation;
  const [rules, setRules] = useState<Rule[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [amountExpected, setAmountExpected] = useState("");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [accountId, setAccountId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmingReminder, setConfirmingReminder] = useState<Reminder | null>(null);
  const [actualAmount, setActualAmount] = useState("");

  const reload = useCallback(async () => {
    const isCurrent = () => identity.current.generation === generation;
    setLoading(true);
    setError(null);
    try {
      const [nextRules, nextReminders] = await Promise.all([
        client.recurrentRuleList({}),
        client.recurrentRuleListReminders({ status: "pending" }),
      ]);
      if (isCurrent()) {
        setRules(nextRules);
        setReminders(nextReminders);
      }
    } catch (cause) {
      if (isCurrent()) setError(errorMessage(cause, "No se pudieron cargar las reglas recurrentes."));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [client, generation]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    setRules([]); setReminders([]); setLoading(true); setError(null); setBusy(false);
    setName(""); setAmountExpected(""); setCurrency("ARS"); setAccountId(""); setBucketId("");
    setFrequency("monthly"); setDayOfMonth("1"); setDayOfWeek("1"); setEditingId(null);
    setConfirmingReminder(null); setActualAmount("");
  }, [generation]);

  const reset = () => {
    setName(""); setAmountExpected(""); setCurrency("ARS"); setAccountId(""); setBucketId("");
    setFrequency("monthly"); setDayOfMonth("1"); setDayOfWeek("1"); setEditingId(null);
  };
  const run = async (operation: () => Promise<unknown>, success?: () => void) => {
    const actionGeneration = generation;
    const actionIsCurrent = () => identity.current.generation === actionGeneration;
    setBusy(true); setError(null);
    try {
      await operation();
      if (!actionIsCurrent()) return;
      success?.();
      await reload();
      if (actionIsCurrent()) onRefresh?.();
    } catch (cause) {
      if (actionIsCurrent()) setError(errorMessage(cause, "No se pudo completar la operación."));
    } finally {
      if (actionIsCurrent()) setBusy(false);
    }
  };

  const matchingAccounts = accounts.filter((account) => account.currency === currency);
  const matchingBuckets = buckets.filter((bucket) => bucket.currency === currency && !bucket.isPaymentBucket);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const common = { name: name.trim(), amountExpected: amountExpected.trim(), currency, accountId, bucketId };
    const schedule: RecurringRuleInput = frequency === "monthly"
      ? { ...common, frequency, dayOfMonth: Number(dayOfMonth) }
      : { ...common, frequency, dayOfWeek: Number(dayOfWeek) };
    void run(() => editingId
      ? client.recurrentRuleUpdate({ id: editingId, ...schedule })
      : client.recurrentRuleCreate(schedule), reset);
  };
  const edit = (rule: Rule) => {
    setEditingId(rule.id); setName(rule.name); setAmountExpected(rule.amountExpected.toString());
    setCurrency(rule.currency); setAccountId(rule.accountId); setBucketId(rule.bucketId);
    setFrequency(rule.frequency); setDayOfMonth(String(rule.dayOfMonth ?? 1)); setDayOfWeek(String(rule.dayOfWeek ?? 1));
  };
  const confirm = (reminder: Reminder) => {
    setConfirmingReminder(reminder); setActualAmount(reminder.amountExpected.toString());
  };

  return <section className="space-y-5" aria-label="Movimientos recurrentes">
    <header><p className="text-sm font-medium text-primary">Automatizá lo repetitivo</p><h1 className="mt-1 text-2xl font-semibold">Recurrentes</h1><p className="mt-1 text-sm text-muted-foreground">Creá gastos fijos y confirmalos cuando correspondan.</p></header>
    {error && <p role="alert">{error}</p>}
    <form onSubmit={submit} className="grid gap-3 rounded-2xl border p-4">
      <h2 className="font-semibold">{editingId ? "Editar regla" : "Nueva regla"}</h2>
      <div className="grid gap-1"><label htmlFor="native-rule-name">Descripción</label><input id="native-rule-name" className={inputClass} required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></div>
      <div className="grid gap-1"><label htmlFor="native-rule-amount">Monto esperado</label><input id="native-rule-amount" className={inputClass} required inputMode="decimal" value={amountExpected} onChange={(event) => setAmountExpected(event.target.value)} /></div>
      <div className="grid gap-1"><label htmlFor="native-rule-currency">Moneda</label><select id="native-rule-currency" className={inputClass} value={currency} onChange={(event) => { setCurrency(event.target.value as Currency); setAccountId(""); setBucketId(""); }}><option value="ARS">ARS</option><option value="USD">USD</option></select></div>
      <div className="grid gap-1"><label htmlFor="native-rule-account">Cuenta</label><select id="native-rule-account" className={inputClass} required value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">Elegí una cuenta</option>{matchingAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></div>
      <div className="grid gap-1"><label htmlFor="native-rule-bucket">Bucket</label><select id="native-rule-bucket" className={inputClass} required value={bucketId} onChange={(event) => setBucketId(event.target.value)}><option value="">Elegí un bucket</option>{matchingBuckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div>
      <fieldset className="grid gap-2"><legend>Frecuencia</legend><div className="grid grid-cols-2 gap-2"><button type="button" aria-pressed={frequency === "monthly"} className={buttonClass} onClick={() => setFrequency("monthly")}>Mensual</button><button type="button" aria-pressed={frequency === "weekly"} className={buttonClass} onClick={() => setFrequency("weekly")}>Semanal</button></div></fieldset>
      {frequency === "monthly"
        ? <div className="grid gap-1"><label htmlFor="native-rule-day-month">Día del mes</label><input id="native-rule-day-month" className={inputClass} type="number" min={1} max={31} required value={dayOfMonth} onChange={(event) => setDayOfMonth(event.target.value)} /></div>
        : <div className="grid gap-1"><label htmlFor="native-rule-day-week">Día de la semana</label><select id="native-rule-day-week" className={inputClass} value={dayOfWeek} onChange={(event) => setDayOfWeek(event.target.value)}>{weekDays.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></div>}
      {(matchingAccounts.length === 0 || matchingBuckets.length === 0) && <p className="text-sm text-muted-foreground">Necesitás una cuenta y un bucket no destinado a pagos en {currency}.</p>}
      <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy || matchingAccounts.length === 0 || matchingBuckets.length === 0}>{busy ? "Guardando…" : editingId ? "Guardar cambios" : "Crear regla"}</button>{editingId && <button type="button" className={buttonClass} onClick={reset}>Cancelar</button>}</div>
    </form>

    <section className="space-y-3"><h2 className="text-lg font-semibold">Reglas</h2>{loading ? <p role="status">Cargando reglas…</p> : !error && rules.length === 0 ? <p>No tenés reglas recurrentes.</p> : rules.map((rule) => <article key={rule.id} className="space-y-2 rounded-xl border p-4"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{rule.name}</h3><span>{rule.active ? "Activa" : "Inactiva"}</span></div><p className="text-sm text-muted-foreground">{formatCurrency(rule.amountExpected.toString(), rule.currency)} · {rule.frequency === "monthly" ? `día ${rule.dayOfMonth}` : weekDays[rule.dayOfWeek ?? 0]}</p><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} aria-label={`Editar ${rule.name}`} onClick={() => edit(rule)}>Editar</button>{rule.active && <button type="button" className={buttonClass} aria-label={`Desactivar ${rule.name}`} disabled={busy} onClick={() => void run(() => client.recurrentRuleArchive({ id: rule.id }))}>Desactivar</button>}</div></article>)}</section>

    <section className="space-y-3"><div><h2 className="text-lg font-semibold">Pendientes</h2><p className="text-sm text-muted-foreground">Movimientos esperando confirmación.</p></div>{loading ? <p role="status">Cargando recordatorios…</p> : !error && reminders.length === 0 ? <p>No tenés recordatorios pendientes.</p> : reminders.map((reminder) => <article key={reminder.id} className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4"><h3 className="font-semibold">{reminder.description}</h3><p>{formatCurrency(reminder.amountExpected.toString(), reminder.currency)} · vence {dateLabel(reminder.scheduledFor)}</p><div className="flex flex-wrap gap-2"><button type="button" className={primaryClass} aria-label={`Confirmar ${reminder.description}`} disabled={busy} onClick={() => confirm(reminder)}>Confirmar</button><button type="button" className={buttonClass} aria-label={`Omitir ${reminder.description}`} disabled={busy} onClick={() => void run(() => client.recurrentRuleSkipReminder({ id: reminder.id }))}>Omitir</button></div></article>)}</section>

    {confirmingReminder && <Dialog open onOpenChange={(open) => { if (!open && !busy) setConfirmingReminder(null); }}><DialogContent aria-describedby={undefined}><form className="w-full max-w-md space-y-4 rounded-2xl border bg-background p-5 shadow-xl" onSubmit={(event) => { event.preventDefault(); const current = confirmingReminder; void run(() => client.recurrentRuleConfirmReminder({ id: current.id, amount: actualAmount.trim() }), () => setConfirmingReminder(null)); }}><DialogTitle>Confirmar gasto</DialogTitle><p className="text-sm text-muted-foreground">Podés ajustar el importe de este mes. La regla no se modifica.</p><div className="grid gap-1"><label htmlFor="native-rule-actual-amount">Monto real</label><input id="native-rule-actual-amount" className={inputClass} required inputMode="decimal" value={actualAmount} onChange={(event) => setActualAmount(event.target.value)} /></div><div className="flex justify-end gap-2"><button type="button" className={buttonClass} onClick={() => setConfirmingReminder(null)}>Cancelar</button><button type="submit" className={primaryClass} disabled={busy}>{busy ? "Confirmando…" : "Confirmar gasto"}</button></div></form></DialogContent></Dialog>}
  </section>;
}

function recoveryRequestKey(userId: string, recoveryId: string, amount: string, accountId: string) {
  return `buckets-recovery-request:${JSON.stringify([userId, recoveryId, money(amount).toString(), accountId])}`;
}

function readRecoveryRequestId(key: string) {
  try { return globalThis.sessionStorage?.getItem(key) ?? null; } catch { return null; }
}

function writeRecoveryRequestId(key: string, clientMutationId: string) {
  try { globalThis.sessionStorage?.setItem(key, clientMutationId); } catch { /* In-memory retry identity remains authoritative. */ }
}

function removeRecoveryRequestId(key: string) {
  try {
    globalThis.sessionStorage?.removeItem(key);
    return true;
  } catch { return false; }
}

export function NativeRecoveryWorkspace({
  client,
  userId,
  accounts,
  onRefresh,
}: {
  client: NativeRecoveryClient;
  userId: string;
  accounts: AccountOption[];
  onRefresh?: () => void;
}) {
  const identity = useRef({ client, userId, generation: 0 });
  if (identity.current.client !== client || identity.current.userId !== userId) {
    identity.current = { client, userId, generation: identity.current.generation + 1 };
  }
  const generation = identity.current.generation;
  const [cancelled, setCancelled] = useState<Recovery[]>([]);
  const [recoveries, setRecoveries] = useState<Recovery[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [accountIds, setAccountIds] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const requestIds = useRef(new Map<string, { clientMutationId: string; settled: boolean }>());

  const reload = useCallback(async () => {
    const isCurrent = () => identity.current.generation === generation;
    setLoading(true); setError(null); setLoadFailed(false);
    try {
      const rows = await client.recoveryList({ status: "open" });
      if (isCurrent()) setRecoveries(rows);
      const closed = await client.recoveryList({ status: "cancelled" });
      if (isCurrent()) setCancelled(closed);
    } catch (cause) {
      if (isCurrent()) {
        setLoadFailed(true);
        setError(errorMessage(cause, "No se pudieron cargar los recuperos."));
      }
    } finally { if (isCurrent()) setLoading(false); }
  }, [client, generation]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    setRecoveries([]); setCancelled([]); setAmounts({}); setAccountIds({}); setLoading(true); setBusy(false);
    setError(null); setLoadFailed(false); setResultMessage(null);
  }, [generation]);

  const settle = async (recovery: Recovery) => {
    const actionGeneration = generation;
    const actionIsCurrent = () => identity.current.generation === actionGeneration;
    const amount = (amounts[recovery.id] ?? recovery.amount.toString()).trim();
    const accountToId = accountIds[recovery.id] ?? "";
    if (!accountToId || !amount) return;
    setBusy(true); setError(null); setResultMessage(null);
    let key: string | null = null;
    try {
      key = recoveryRequestKey(userId, recovery.id, amount, accountToId);
      const previous = requestIds.current.get(key);
      const storedId = previous?.settled ? null : readRecoveryRequestId(key);
      const clientMutationId = previous && !previous.settled
        ? previous.clientMutationId
        : storedId ?? crypto.randomUUID();
      requestIds.current.set(key, { clientMutationId, settled: false });
      writeRecoveryRequestId(key, clientMutationId);
      const result = await client.recoverySettle({ recoveryId: recovery.id, amount, accountToId, clientMutationId });
      if (!actionIsCurrent()) return;
      requestIds.current.set(key, { clientMutationId, settled: true });
      if (removeRecoveryRequestId(key)) requestIds.current.delete(key);
      setAmounts((current) => ({ ...current, [recovery.id]: "" }));
      setAccountIds((current) => ({ ...current, [recovery.id]: "" }));
      const allocation = result.allocationReason === "missing_fx"
        ? "Falta la cotización para calcular la reserva de tarjeta."
        : result.paymentBucketId
          ? `${formatCurrency(result.reservedAmount, result.currency)} reservados; ${formatCurrency(result.unallocatedAmount, result.currency)} en Para asignar.`
          : "Recuperación registrada.";
      setResultMessage(result.remaining === "0"
        ? `Recupero liquidado. ${allocation}`
        : `Cobro registrado: ${formatCurrency(result.settledAmount, result.currency)}; restan ${formatCurrency(result.remaining, result.currency)}. ${allocation}`);
      await reload();
      if (actionIsCurrent()) onRefresh?.();
    } catch (cause) {
      if (actionIsCurrent()) setError(errorMessage(cause, "No se pudo registrar el cobro."));
    } finally { if (actionIsCurrent()) setBusy(false); }
  };

  return <section className="space-y-4" aria-label="Recuperos pendientes"><header><h1 className="text-2xl font-semibold">Recuperos</h1><p className="text-sm text-muted-foreground">Registrá los importes realmente recibidos por gastos compartidos.</p></header>
    {error && <p role="alert">{error}</p>}{resultMessage && <p role="status">{resultMessage}</p>}
    {loading ? <p role="status">Cargando recuperos…</p> : loadFailed ? null : recoveries.length === 0 ? <p>No hay recuperos pendientes.</p> : recoveries.map((recovery) => {
      const currency = recovery.currency;
      const matches = accounts.filter((account) => account.currency === currency && account.type !== "credit_card");
      const amount = amounts[recovery.id] ?? recovery.amount.toString();
      return <article key={recovery.id} className="space-y-3 rounded-xl border p-4"><div><h2 className="font-semibold">{recovery.movement.sharedWith ?? "Gasto compartido"}</h2><p className="text-sm text-muted-foreground">{recovery.movement.description || "Sin descripción"}</p><p className="mt-1 font-medium">Pendiente {formatCurrency(recovery.amount.toString(), currency)}</p></div><div className="grid gap-3 sm:grid-cols-2"><div className="grid gap-1"><label htmlFor={`native-recovery-amount-${recovery.id}`}>Importe recibido</label><input id={`native-recovery-amount-${recovery.id}`} className={inputClass} inputMode="decimal" value={amount} onChange={(event) => setAmounts((current) => ({ ...current, [recovery.id]: event.target.value }))} /></div><div className="grid gap-1"><label htmlFor={`native-recovery-account-${recovery.id}`}>Ingresó en</label><select id={`native-recovery-account-${recovery.id}`} className={inputClass} value={accountIds[recovery.id] ?? ""} onChange={(event) => setAccountIds((current) => ({ ...current, [recovery.id]: event.target.value }))}><option value="">Elegí una cuenta</option>{matches.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}</select></div></div>{matches.length === 0 && <p className="text-sm text-muted-foreground">No hay una cuenta real disponible en {currency}.</p>}<button type="button" className={primaryClass} disabled={busy || !accountIds[recovery.id] || !amount} onClick={() => void settle(recovery)}>{busy ? "Registrando…" : "Registrar cobro"}</button><RecoveryCancellation key={`${userId}-${generation}-${recovery.id}-${recovery.amount}`} recovery={recovery} disabled={busy} cancel={(input) => client.recoveryCancel(input)} onSuccess={async () => {
        if (identity.current.generation !== generation) return;
        setResultMessage("Cancelación sin cobro registrada. Revisá el presupuesto y la cobertura de tarjeta.");
        await reload();
        if (identity.current.generation === generation) onRefresh?.();
      }} /></article>;
    })}
    {!!cancelled.length && <div><h2 className="font-semibold">Cancelados sin cobro</h2>{cancelled.map((row) => <p key={row.id} className="break-words">{row.movement.sharedWith} · {row.movement.description} · {formatCurrency(row.amount.toString(), row.currency)} · {row.settlementMovement?.description ?? "Cancelado sin cobro"}</p>)}</div>}
  </section>;
}
