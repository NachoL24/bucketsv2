"use client";

import { useState } from "react";
import { toast } from "sonner";

import { formatCurrency } from "@/lib/format";
import { api } from "@/trpc/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Frequency = "monthly" | "weekly";
type Currency = "ARS" | "USD";

const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const weekDays = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

function dateLabel(date: Date | string) {
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date));
}

export default function RecurrentesPage() {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();
  const rules = api.recurrentRule.list.useQuery();
  const reminders = api.recurrentRule.listReminders.useQuery({ status: "pending" });
  const [name, setName] = useState("");
  const [amountExpected, setAmountExpected] = useState("");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [accountId, setAccountId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmingReminder, setConfirmingReminder] = useState<NonNullable<typeof reminders.data>[number] | null>(null);
  const [actualAmount, setActualAmount] = useState("");

  const invalidateRules = () => Promise.all([
    utils.recurrentRule.list.invalidate(),
    utils.recurrentRule.listReminders.invalidate(),
  ]);
  const reset = () => {
    setName(""); setAmountExpected(""); setCurrency("ARS"); setAccountId(""); setBucketId("");
    setFrequency("monthly"); setDayOfMonth("1"); setDayOfWeek("1"); setEditingId(null);
  };
  const create = api.recurrentRule.create.useMutation({
    onSuccess: async () => { await invalidateRules(); reset(); toast.success("Regla creada"); },
    onError: (error) => toast.error(error.message),
  });
  const update = api.recurrentRule.update.useMutation({
    onSuccess: async () => { await invalidateRules(); reset(); toast.success("Regla actualizada"); },
    onError: (error) => toast.error(error.message),
  });
  const archive = api.recurrentRule.archive.useMutation({
    onSuccess: async () => { await invalidateRules(); toast.success("Regla desactivada"); },
    onError: (error) => toast.error(error.message),
  });
  const confirm = api.recurrentRule.confirmReminder.useMutation({
    onSuccess: async () => {
      await Promise.all([invalidateRules(), utils.overview.get.invalidate(), utils.movement.list.invalidate()]);
      setConfirmingReminder(null);
      setActualAmount("");
      toast.success("Gasto cargado");
    },
    onError: (error) => toast.error(error.message),
  });
  const skip = api.recurrentRule.skipReminder.useMutation({
    onSuccess: async () => { await invalidateRules(); toast.success("Recordatorio omitido"); },
    onError: (error) => toast.error(error.message),
  });

  const accounts = (overview.data?.accounts ?? []).filter((account) => account.currency === currency);
  const buckets = (overview.data?.buckets ?? []).filter((bucket) => bucket.currency === currency && !bucket.isPaymentBucket);
  const busy = create.isPending || update.isPending;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const common = { name: name.trim(), amountExpected, currency, accountId, bucketId };
    const schedule = frequency === "monthly"
      ? { frequency, dayOfMonth: Number(dayOfMonth) }
      : { frequency, dayOfWeek: Number(dayOfWeek) };
    if (editingId) update.mutate({ id: editingId, ...common, ...schedule });
    else create.mutate({ ...common, ...schedule });
  }

  function edit(rule: NonNullable<typeof rules.data>[number]) {
    setEditingId(rule.id); setName(rule.name); setAmountExpected(rule.amountExpected.toString());
    setCurrency(rule.currency); setAccountId(rule.accountId); setBucketId(rule.bucketId);
    setFrequency(rule.frequency); setDayOfMonth(String(rule.dayOfMonth ?? 1)); setDayOfWeek(String(rule.dayOfWeek ?? 1));
  }

  return <div className="flex flex-col gap-6">
    <div><p className="text-sm font-medium text-primary">Automatizá lo repetitivo</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Recurrentes</h1><p className="mt-1 text-sm text-muted-foreground">Creá gastos fijos y confirmalos cuando correspondan.</p></div>

    <Card className="glass-panel"><CardContent className="p-4 sm:p-6">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="rule-name" className="text-sm text-muted-foreground">Descripción</Label><Input id="rule-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alquiler, Netflix..." className="h-11 rounded-xl" /></div>
        <div className="flex flex-col gap-2"><Label htmlFor="rule-amount" className="text-sm text-muted-foreground">Monto esperado</Label><div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg font-semibold text-primary">$</span><Input id="rule-amount" required inputMode="decimal" value={amountExpected} onChange={(e) => setAmountExpected(e.target.value)} className="h-11 rounded-xl pl-8 text-lg font-semibold tabular-nums" /></div></div>
        <div className="flex flex-col gap-2"><Label htmlFor="rule-currency" className="text-sm text-muted-foreground">Moneda</Label><select id="rule-currency" className={selectClass} value={currency} onChange={(e) => { setCurrency(e.target.value as Currency); setAccountId(""); setBucketId(""); }}><option value="ARS">ARS</option><option value="USD">USD</option></select></div>
        <div className="flex flex-col gap-2"><Label htmlFor="rule-account">Cuenta</Label><select id="rule-account" required className={selectClass} value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Elegí una cuenta</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></div>
        <div className="flex flex-col gap-2"><Label htmlFor="rule-bucket">Bucket</Label><select id="rule-bucket" required className={selectClass} value={bucketId} onChange={(e) => setBucketId(e.target.value)}><option value="">Elegí un bucket</option>{buckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div>
        <div className="flex flex-col gap-2"><Label className="text-sm text-muted-foreground">Frecuencia</Label><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setFrequency("monthly")} className={`h-11 rounded-xl border text-sm font-medium transition ${frequency === "monthly" ? "border-primary/60 bg-primary/15 text-primary" : "border-input text-muted-foreground hover:bg-muted"}`} aria-pressed={frequency === "monthly"}>Mensual</button><button type="button" onClick={() => setFrequency("weekly")} className={`h-11 rounded-xl border text-sm font-medium transition ${frequency === "weekly" ? "border-primary/60 bg-primary/15 text-primary" : "border-input text-muted-foreground hover:bg-muted"}`} aria-pressed={frequency === "weekly"}>Semanal</button></div></div>
        {frequency === "monthly" ? <div className="flex flex-col gap-2"><Label htmlFor="rule-day-month">Día del mes</Label><Input id="rule-day-month" required type="number" min="1" max="31" value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} /></div> : <div className="flex flex-col gap-2"><Label htmlFor="rule-day-week">Día de la semana</Label><select id="rule-day-week" className={selectClass} value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)}>{weekDays.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></div>}
        <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row"><Button type="submit" disabled={busy || accounts.length === 0 || buckets.length === 0} className="h-11 rounded-xl">{busy ? "Guardando..." : editingId ? "Guardar cambios" : "Crear regla"}</Button>{editingId && <Button type="button" variant="outline" onClick={reset} className="h-11 rounded-xl">Cancelar</Button>}</div>
        {(accounts.length === 0 || buckets.length === 0) && <p className="text-sm text-muted-foreground sm:col-span-2">Necesitás una cuenta y un bucket no destinado a pagos en {currency}.</p>}
      </form>
    </CardContent></Card>

    <section className="flex flex-col gap-3"><h2 className="text-lg font-semibold">Reglas activas</h2>
      {rules.isLoading ? <p className="text-sm text-muted-foreground">Cargando...</p> : rules.isError ? <p className="text-sm text-destructive">No se pudieron cargar las reglas.</p> : rules.data?.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no tenés reglas recurrentes.</p> : rules.data?.map((rule) => <Card key={rule.id} className="glass-panel"><CardContent className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center"><div className="min-w-0"><div className="flex items-center gap-2"><span className={`size-2 rounded-full ${rule.active ? "bg-emerald-400" : "bg-muted-foreground"}`} /><p className="truncate text-base font-semibold">{rule.name}</p></div><p className="mt-1 text-sm text-muted-foreground">{formatCurrency(rule.amountExpected.toString(), rule.currency)} · {rule.frequency === "monthly" ? `día ${rule.dayOfMonth}` : weekDays[rule.dayOfWeek!]}</p></div><div className="flex flex-wrap gap-2 sm:justify-end"><Button size="sm" variant="outline" onClick={() => edit(rule)}>Editar</Button>{rule.active && <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={archive.isPending} onClick={() => archive.mutate({ id: rule.id })}>Desactivar</Button>}</div></CardContent></Card>)}</section>

    <section className="flex flex-col gap-3"><div><h2 className="text-lg font-semibold">Pendientes</h2><p className="text-sm text-muted-foreground">Movimientos esperando confirmación</p></div>
      {reminders.isLoading ? <p className="text-sm text-muted-foreground">Cargando...</p> : reminders.isError ? <p className="text-sm text-destructive">No se pudieron cargar los recordatorios.</p> : reminders.data?.length === 0 ? <p className="text-sm text-muted-foreground">No tenés recordatorios pendientes.</p> : reminders.data?.map((reminder) => <Card key={reminder.id} className="border-primary/30 bg-primary/5"><CardContent className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:items-center"><div className="min-w-0"><p className="truncate text-base font-semibold">{reminder.description}</p><p className="mt-1 text-sm text-muted-foreground">{formatCurrency(reminder.amountExpected.toString(), reminder.currency)} · vence {dateLabel(reminder.scheduledFor)}</p></div><div className="grid grid-cols-2 gap-2"><Button size="sm" className="h-10 rounded-xl" disabled={confirm.isPending || skip.isPending} onClick={() => { setConfirmingReminder(reminder); setActualAmount(reminder.amountExpected.toString()); }}>Confirmar</Button><Button size="sm" variant="outline" className="h-10 rounded-xl" disabled={confirm.isPending || skip.isPending} onClick={() => skip.mutate({ id: reminder.id })}>Omitir</Button></div></CardContent></Card>)}</section>

    <Dialog open={Boolean(confirmingReminder)} onOpenChange={(open) => !open && setConfirmingReminder(null)}>
      <DialogContent>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (confirmingReminder) confirm.mutate({ id: confirmingReminder.id, amount: actualAmount });
        }}>
          <DialogHeader>
            <DialogTitle>Confirmar gasto</DialogTitle>
            <DialogDescription>Podés ajustar el importe de este mes. La regla no se modifica.</DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label htmlFor="actual-amount">Monto</Label>
            <Input id="actual-amount" required inputMode="decimal" value={actualAmount} onChange={(event) => setActualAmount(event.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmingReminder(null)}>Cancelar</Button>
            <Button type="submit" disabled={confirm.isPending}>{confirm.isPending ? "Confirmando..." : "Confirmar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
