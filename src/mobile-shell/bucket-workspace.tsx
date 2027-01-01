import { ContextHistoryLink } from "@/features/movements/context-history-link";
import React, { useEffect, useMemo, useRef, useState } from "react";

import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { money } from "@/lib/money";
import type { DashboardAssignment } from "@/server/services/dashboard-overview";
import { bucketBudgetBalance } from "@/features/buckets/budget-balance";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount } from "@/features/buckets/display-currency";
import { BudgetFundingForm, FondearForm } from "@/features/buckets/funding-form";
import { PaymentReserveDialog, PaymentReserveSummary, usePendingPaymentReserve, type PaymentReserveClient } from "@/features/buckets/payment-reserve";

type Currency = "ARS" | "USD";
export type NativeBucketAccount = { id: string; name: string; currency: Currency; type: string };
export type NativeBucketOption = { id: string; name: string; currency: Currency; isPaymentBucket: boolean };

export type NativeBucketDetailDto = {
  id: string;
  name: string;
  currency: Currency;
  monthlyTarget: string | null;
  goalTarget: string | null;
  goalDeadline?: string | null;
  available: string;
  budgetAssignment?: DashboardAssignment | null;
  isPaymentBucket: boolean;
  funding: Array<{ sourceCurrency: Currency; amount: string }>;
  history: Array<{ month: string; allocated: string; transferred: string; spent: string; available: string }>;
  firm: string;
  slices: Array<{ currency: string; amount: string }>;
  debt: string | null;
  fxRateUsdArs: string | null;
  movements: Array<{
    id: string;
    type: string;
    occurredAt: string;
    description: string | null;
    firmDelta: string | null;
    reserveDelta: string | null;
    reserveCurrency: Currency | null;
    counterpartAccountName: string | null;
    counterpartBucketName: string | null;
  }>;
};

export type NativeBucketClient = PaymentReserveClient & {
  bucketDetail(input: { id: string }): Promise<NativeBucketDetailDto>;
  bucketCreate(input: { name: string; currency: Currency; monthlyTarget?: string; goalTarget?: string; goalDeadline?: string }): Promise<unknown>;
  bucketUpdate(input: { id: string; name?: string; monthlyTarget?: string; goalTarget?: string; goalDeadline?: string | null }): Promise<unknown>;
  bucketArchive(input: { id: string }): Promise<unknown>;
  bucketReleaseBudget(input: { bucketId: string; amountArs: string; clientMutationId: string; toBucketId?: string }): Promise<unknown>;
  bucketFundBudget(input: { bucketId: string; amountArs: string; clientMutationId: string }): Promise<unknown>;
  bucketFund(input: { bucketId: string; amount: string; sourceCurrency?: Currency; indicativeRate?: string }): Promise<unknown>;
  bucketReassign(input: { fromId: string; toId: string; amount: string }): Promise<unknown>;
  bucketWithdraw(input: { bucketId: string; sourceCurrency: Currency; amount: string }): Promise<unknown>;
  bucketConvert(input: { bucketId: string; sourceCurrency: Currency; amount: string; rate: string; fromAccountId: string; toAccountId: string }): Promise<unknown>;
  bucketConvertPaymentSlice(input: { bucketId: string; sliceCurrency: Currency; amount: string; rate: string; fromAccountId: string; toAccountId: string }): Promise<unknown>;
  bucketPaymentReleaseForeignSlice(input: { bucketId: string; sourceCurrency: Currency; amount: string }): Promise<unknown>;
  bucketPaymentWithdrawExcess(input: { bucketId: string; amount: string }): Promise<unknown>;
  bucketPaymentCover(input: { bucketId: string; amount: string; fromBucketId?: string }): Promise<unknown>;
};

function ActionPanel({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border p-4">
      <button type="button" className="min-h-11 font-semibold" aria-expanded={open} onClick={onToggle}>{title}</button>
      {open && <div className="mt-3 space-y-3">{children}</div>}
    </section>
  );
}

export function NativeBucketCreate({
  client,
  onCreated,
}: {
  client: Pick<NativeBucketClient, "bucketCreate">;
  onCreated?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [monthlyTarget, setMonthlyTarget] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalDeadline, setGoalDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await client.bucketCreate({
        name: name.trim(), currency,
        monthlyTarget: monthlyTarget.trim() || undefined,
        goalTarget: goalTarget.trim() || undefined,
        goalDeadline: goalDeadline || undefined,
      });
      setName(""); setMonthlyTarget(""); setGoalTarget(""); setGoalDeadline("");
      setOpen(false);
      onCreated?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear el bucket.");
    } finally { setBusy(false); }
  };

  return (
    <section className="native-bucket-create">
      <button type="button" className="min-h-11 rounded-lg border px-3 font-semibold text-primary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>Nuevo bucket</button>
      {open && <form className="mt-4 grid gap-3" onSubmit={submit}>
        <div className="grid gap-1"><label htmlFor="native-bucket-name">Nombre</label><input id="native-bucket-name" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required /></div>
        <div className="grid gap-1"><label htmlFor="native-bucket-currency">Moneda</label><select id="native-bucket-currency" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={currency} onChange={(event) => setCurrency(event.target.value as Currency)}><option value="ARS">ARS</option><option value="USD">USD</option></select></div>
        <div className="grid gap-1"><label htmlFor="native-bucket-monthly-target">Meta mensual (opcional)</label><input id="native-bucket-monthly-target" className="min-h-11 rounded-xl border bg-background px-3 text-base" inputMode="decimal" value={monthlyTarget} onChange={(event) => setMonthlyTarget(event.target.value)} /></div>
        <div className="grid gap-1"><label htmlFor="native-bucket-goal-target">Meta objetivo (opcional)</label><input id="native-bucket-goal-target" className="min-h-11 rounded-xl border bg-background px-3 text-base" inputMode="decimal" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} /></div>
        <div className="grid gap-1"><label htmlFor="native-bucket-deadline">Fecha objetivo (opcional)</label><input id="native-bucket-deadline" type="date" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={goalDeadline} onChange={(event) => setGoalDeadline(event.target.value)} /></div>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Creando…" : "Crear bucket"}</button>
      </form>}
    </section>
  );
}

export function NativeBucketDetail({
  client,
  id,
  accounts,
  buckets,
  onBack,
  onRefresh,
  onArchive,
}: {
  client: NativeBucketClient;
  id: string;
  accounts: NativeBucketAccount[];
  buckets: NativeBucketOption[];
  onBack?: () => void;
  onRefresh?: () => void;
  onArchive?: () => void;
}) {
  const [detail, setDetail] = useState<NativeBucketDetailDto | null>(null);
  const pendingCurrency = detail?.currency === "USD" ? "ARS" : "USD";
  const hasPendingRelease = usePendingPaymentReserve(id, pendingCurrency);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorId, setLoadErrorId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [panel, setPanel] = useState<string | null>(null);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fundAmount, setFundAmount] = useState("");
  const [releaseCurrency, setReleaseCurrency] = useState<Currency | null>(null);
  const currentId = useRef(id);
  currentId.current = id;

  useEffect(() => {
    let active = true;
    setDetail(null);
    setLoadError(null);
    setLoadErrorId(null);
    setPanel(null);
    setMoreActionsOpen(false);
    setBusy(false);
    setError(null);
    setValues({});
    setFundAmount("");
    setReleaseCurrency(null);
    void client.bucketDetail({ id }).then((result) => { if (active) setDetail(result); }).catch((cause: unknown) => {
      if (active) {
        setLoadError(cause instanceof Error ? cause.message : "No se pudo cargar el bucket.");
        setLoadErrorId(id);
      }
    });
    return () => { active = false; };
  }, [client, id, attempt]);

  const availableCurrencies = useMemo(() => [...new Set(accounts.map((account) => account.currency))], [accounts]);
  const realAccounts = accounts.filter((account) => account.type !== "credit_card");
  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const value = (key: string) => values[key] ?? "";
  const effectiveCurrency = (key: string, options: Currency[], fallback?: Currency) => {
    const selected = value(key);
    if (options.includes(selected as Currency)) return selected as Currency;
    if (fallback && options.includes(fallback)) return fallback;
    return options[0] ?? "";
  };
  const effectiveAccountId = (key: string, currencies: Currency[], seed?: string) => {
    const options = realAccounts.filter((account) => currencies.includes(account.currency));
    const selected = value(key);
    if (options.some((account) => account.id === selected)) return selected;
    if (seed && options.some((account) => account.id === seed)) return seed;
    return options[0]?.id ?? "";
  };
  const reload = (bucketId: string) => {
    if (currentId.current !== bucketId) return;
    onRefresh?.();
    setAttempt((version) => version + 1);
  };
  const run = async (bucketId: string, operation: () => Promise<unknown>) => {
    if (currentId.current !== bucketId) return;
    setBusy(true); setError(null);
    try {
      await operation();
      if (currentId.current !== bucketId) return;
      setPanel(null); setValues({}); setFundAmount(""); reload(bucketId);
    }
    catch (cause) {
      if (currentId.current === bucketId) {
        setError(cause instanceof Error ? cause.message : "No se pudo guardar el cambio.");
      }
    }
    finally { if (currentId.current === bucketId) setBusy(false); }
  };

  if (loadError && loadErrorId === id) return <section role="alert" className="space-y-3"><p>{loadError}</p><button type="button" onClick={() => setAttempt((version) => version + 1)}>Reintentar</button></section>;
  if (!detail || detail.id !== id) return <p role="status">Cargando bucket…</p>;
  const d = detail;
  const budget = bucketBudgetBalance(d, d.budgetAssignment);
  const isMultiCurrency = availableCurrencies.length > 1;
  const foreignFunding = d.funding.filter((funding) => funding.sourceCurrency !== d.currency);
  const otherBuckets = budget.projected && d.budgetAssignment?.status === "estimated"
    ? d.budgetAssignment.budgetBuckets.filter(bucket => bucket.id !== d.id)
    : buckets.filter((bucket) => bucket.currency === d.currency && bucket.id !== d.id && !bucket.isPaymentBucket);
  const fundingCurrencies = d.funding.map((funding) => funding.sourceCurrency);
  const withdrawCurrency = effectiveCurrency("withdrawCurrency", fundingCurrencies, d.currency);
  const convertCurrencyOptions = foreignFunding.map((funding) => funding.sourceCurrency);
  const convertCurrency = effectiveCurrency("convertCurrency", convertCurrencyOptions, foreignFunding[0]?.sourceCurrency);
  const convertFromAccount = effectiveAccountId(
    "fromAccount",
    convertCurrency ? [convertCurrency] : [],
    realAccounts.find((account) => account.currency === convertCurrency)?.id,
  );
  const convertToAccount = effectiveAccountId(
    "toAccount",
    [d.currency],
    realAccounts.find((account) => account.currency === d.currency)?.id,
  );
  const sliceCurrencyValue = value("sliceCurrency");
  const sliceCurrency: Currency | "" = sliceCurrencyValue === "ARS" || sliceCurrencyValue === "USD" ? sliceCurrencyValue : "";
  const sliceFromAccount = effectiveAccountId(
    "sliceFromAccount",
    sliceCurrency ? [sliceCurrency] : [],
    realAccounts.find((account) => account.currency === sliceCurrency)?.id,
  );
  const sliceToAccount = effectiveAccountId(
    "sliceToAccount",
    [d.currency],
    realAccounts.find((account) => account.currency === d.currency)?.id,
  );
  const openPanel = (next: string) => {
    setError(null);
    setPanel((current) => current === next ? null : next);
    if (next === "edit") {
      setValue("name", d.name); setValue("monthlyTarget", d.monthlyTarget ?? ""); setValue("goalTarget", d.goalTarget ?? ""); setValue("goalDeadline", d.goalDeadline ?? "");
    }
  };

  const archive = async () => {
    if (!window.confirm(`¿Archivar ${d.name}?`)) return;
    if (currentId.current !== d.id) return;
    setBusy(true); setError(null);
    try {
      await client.bucketArchive({ id: d.id });
      if (currentId.current === d.id) onArchive?.();
    }
    catch (cause) {
      if (currentId.current === d.id) setError(cause instanceof Error ? cause.message : "No se pudo archivar el bucket.");
    }
    finally { if (currentId.current === d.id) setBusy(false); }
  };

  const field = (label: string, key: string, inputMode: "decimal" | "text" = "decimal") => (
    <div className="grid gap-1" key={key}><label htmlFor={`bucket-${key}`}>{label}</label><input id={`bucket-${key}`} className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" inputMode={inputMode} value={value(key)} onChange={(event) => setValue(key, event.target.value)} /></div>
  );
  const accountSelect = (label: string, key: string, currencies: Currency[], seed?: string) => (
    <div className="grid gap-1" key={key}><label htmlFor={`bucket-${key}`}>{label}</label><select id={`bucket-${key}`} className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={effectiveAccountId(key, currencies, seed)} onChange={(event) => setValue(key, event.target.value)}><option value="">Elegí una cuenta</option>{realAccounts.filter((account) => currencies.includes(account.currency)).map((account) => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}</select></div>
  );
  return (
    <section className="grid gap-5 lg:grid-cols-[minmax(16rem,0.7fr)_minmax(0,1.3fr)] lg:items-start" aria-label={`Detalle de ${d.name}`}>
      <header className="min-w-0 space-y-3 rounded-3xl border bg-card p-5 sm:p-6">
        {onBack && <button type="button" className="min-h-11 underline" onClick={onBack}>← Buckets</button>}
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p className="text-sm text-muted-foreground">{d.currency}{d.isPaymentBucket ? " · pago de tarjeta" : ""}</p>
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <EnvelopeDisplayAmount className="break-words text-3xl font-semibold tabular-nums tracking-tight"
              amount={d.isPaymentBucket ? d.debt ?? "0" : budget.amount} currency={d.isPaymentBucket ? d.currency : budget.currency} estimated={budget.estimated}
              fxRate={d.fxRateUsdArs} nativeOnly={d.isPaymentBucket}
              primaryClassName={!d.isPaymentBucket && Number(budget.amount) < 0 ? "text-destructive" : ""} />
            {d.isPaymentBucket ? <p className="text-xs text-muted-foreground">Deuda pendiente en {d.currency}</p> : budget.projected && <p className="text-xs text-muted-foreground">Presupuesto en ARS · disponible para gastar</p>}
          </div>
          {!d.isPaymentBucket && <EnvelopeCurrencyToggle fxRate={d.fxRateUsdArs} />}
        </div>

      </header>
      {error && <p role="alert" className="lg:col-start-1">{error}</p>}

      {!d.isPaymentBucket && <div className="lg:col-start-1"><ActionPanel title="Fondear" open={panel === "fund"} onToggle={() => openPanel("fund")}>
        {budget.projected ? <BudgetFundingForm amount={fundAmount} setAmount={setFundAmount} isPending={busy}
          onSubmit={(payload) => { void run(d.id, () => client.bucketFundBudget({ bucketId: d.id, ...payload })); }} />
          : d.budgetAssignment && d.budgetAssignment.status !== "estimated" && d.budgetAssignment.status !== "no_confirmed_protection"
          ? <p role="status">Revisá las protecciones y cotización del presupuesto para fondear.</p>
          : <FondearForm bucketCurrency={d.currency} isMultiCurrency={isMultiCurrency} accounts={accounts} amount={fundAmount} setAmount={setFundAmount} isPending={busy} onSubmit={(payload) => { void run(d.id, () => client.bucketFund({ bucketId: d.id, ...payload })); }} />}
      </ActionPanel></div>}

      {!d.isPaymentBucket && <div className="rounded-2xl border bg-card p-4 lg:col-start-1">
        <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left font-medium" aria-expanded={moreActionsOpen} aria-controls="bucket-secondary-actions" onClick={() => setMoreActionsOpen((open) => !open)}>
          Más acciones <span aria-hidden="true" className={`text-muted-foreground transition-transform ${moreActionsOpen ? "rotate-180" : ""}`}>⌄</span>
        </button>
        {moreActionsOpen && <div id="bucket-secondary-actions" className="mt-2 grid gap-2 sm:grid-cols-2">
          <button type="button" className="min-h-11 rounded-xl border px-3 text-left" onClick={() => { setMoreActionsOpen(false); openPanel("edit"); }}>Editar</button>
          <button type="button" className="min-h-11 rounded-xl border px-3 text-left" disabled={busy} onClick={() => void archive()}>Archivar</button>
          <button type="button" disabled={budget.projected && !(Number((budget.plan.releasableArs ?? budget.plan.spendableArs)) > 0)} className="min-h-11 rounded-xl border px-3 text-left" onClick={() => { setMoreActionsOpen(false); openPanel("withdraw"); }}>Devolver a Para asignar</button>
          <button type="button" disabled={budget.projected && !(Number((budget.plan.releasableArs ?? budget.plan.spendableArs)) > 0)} className="min-h-11 rounded-xl border px-3 text-left" onClick={() => { setMoreActionsOpen(false); openPanel("reassign"); }}>Reasignar a otro bucket</button>
          {foreignFunding.length > 0 && <button type="button" className="min-h-11 rounded-xl border px-3 text-left" onClick={() => { setMoreActionsOpen(false); openPanel("convert"); }}>Convertir reserva</button>}
        </div>}
      </div>}

      {panel === "edit" && <form className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1" onSubmit={(event) => { event.preventDefault(); void run(d.id, () => client.bucketUpdate({ id: d.id, name: value("name").trim() || undefined, monthlyTarget: value("monthlyTarget").trim() || undefined, goalTarget: value("goalTarget").trim() || undefined, goalDeadline: value("goalDeadline") || null })); }}>
        {field("Nombre del bucket", "name", "text")}{field("Meta mensual", "monthlyTarget")}{field("Meta objetivo", "goalTarget")}
        <div className="grid gap-1"><label htmlFor="bucket-goalDeadline">Fecha objetivo</label><input id="bucket-goalDeadline" type="date" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("goalDeadline")} onChange={(event) => setValue("goalDeadline", event.target.value)} /></div>
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Guardar bucket"}</button>
      </form>}

      {panel === "withdraw" && budget.projected && <div className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1">
        <BudgetFundingForm operation="release" maxArs={(budget.plan.releasableArs ?? budget.plan.spendableArs)} amount={value("withdrawAmount")}
          setAmount={next => setValue("withdrawAmount", next)} isPending={busy}
          onSubmit={payload => { void run(d.id, () => client.bucketReleaseBudget({ bucketId: d.id, ...payload })); }} />
      </div>}
      {panel === "withdraw" && !budget.projected && <form className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1" onSubmit={(event) => { event.preventDefault(); if (withdrawCurrency) void run(d.id, () => client.bucketWithdraw({ bucketId: d.id, sourceCurrency: withdrawCurrency as Currency, amount: value("withdrawAmount").trim() })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-withdrawCurrency">Moneda de origen</label><select id="bucket-withdrawCurrency" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={withdrawCurrency} onChange={(event) => setValue("withdrawCurrency", event.target.value)}>{d.funding.map((funding) => <option key={funding.sourceCurrency} value={funding.sourceCurrency}>{funding.sourceCurrency} disponible: {formatCurrency(funding.amount, funding.sourceCurrency)}</option>)}</select></div>
        {field("Monto a devolver", "withdrawAmount")}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !withdrawCurrency}>{busy ? "Guardando…" : "Devolver"}</button>
      </form>}

      {panel === "reassign" && budget.projected && <div className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1">
        <div className="grid gap-1"><label htmlFor="bucket-budget-to">Sobre destino</label><select id="bucket-budget-to" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("toBucketId")} onChange={event => setValue("toBucketId", event.target.value)}><option value="">Elegí un sobre</option>{otherBuckets.map(bucket => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div>
        {value("toBucketId") && <BudgetFundingForm key={value("toBucketId")} operation="reassign" maxArs={(budget.plan.releasableArs ?? budget.plan.spendableArs)}
          amount={value("reassignAmount")} setAmount={next => setValue("reassignAmount", next)} isPending={busy}
          onSubmit={payload => { void run(d.id, () => client.bucketReleaseBudget({ bucketId: d.id, toBucketId: value("toBucketId"), ...payload })); }} />}
      </div>}
      {panel === "reassign" && !budget.projected && <form className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1" onSubmit={(event) => { event.preventDefault(); void run(d.id, () => client.bucketReassign({ fromId: d.id, toId: value("toBucketId"), amount: value("reassignAmount").trim() })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-toBucketId">Bucket destino</label><select id="bucket-toBucketId" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("toBucketId")} onChange={(event) => setValue("toBucketId", event.target.value)}><option value="">Elegí un bucket</option>{otherBuckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div>
        {field("Monto a reasignar", "reassignAmount")}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !value("toBucketId")}>{busy ? "Guardando…" : "Reasignar"}</button>
      </form>}

      {panel === "convert" && <form className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1" onSubmit={(event) => { event.preventDefault(); if (convertCurrency && convertFromAccount && convertToAccount) void run(d.id, () => client.bucketConvert({ bucketId: d.id, sourceCurrency: convertCurrency as Currency, amount: value("convertAmount").trim(), rate: value("convertRate").trim(), fromAccountId: convertFromAccount, toAccountId: convertToAccount })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-convertCurrency">Moneda reservada</label><select id="bucket-convertCurrency" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={convertCurrency} onChange={(event) => setValue("convertCurrency", event.target.value)}>{foreignFunding.map((row) => <option key={row.sourceCurrency} value={row.sourceCurrency}>{row.sourceCurrency}</option>)}</select></div>
        {field("Monto a convertir", "convertAmount")}{field(`Cotización (1 ${convertCurrency} = ? ${d.currency})`, "convertRate")}
        {accountSelect("Cuenta de origen", "fromAccount", convertCurrency ? [convertCurrency] : [], realAccounts.find((account) => account.currency === convertCurrency)?.id)}
        {accountSelect("Cuenta de destino", "toAccount", [d.currency], realAccounts.find((account) => account.currency === d.currency)?.id)}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !convertCurrency || !convertFromAccount || !convertToAccount}>{busy ? "Guardando…" : "Convertir reserva"}</button>
      </form>}

      {d.isPaymentBucket && <section className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1">
        <h2 className="font-semibold">Reserva de pago</h2>
        <PaymentReserveSummary currency={d.currency} firm={d.firm} debt={d.debt} slices={d.slices} fxRateUsdArs={d.fxRateUsdArs} />
        {d.slices.filter(slice => money(slice.amount).gt(0)).map((slice) => <div key={slice.currency} className="space-y-2 border-t pt-3"><p className="text-sm text-muted-foreground">Reserva en {slice.currency}</p><div className="flex flex-wrap gap-2"><button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("sliceCurrency", slice.currency); setValue("sliceAmount", slice.amount); setValue("sliceRate", d.fxRateUsdArs ?? ""); openPanel("convertSlice"); }}>Registrar cambio</button><button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => setReleaseCurrency(slice.currency as Currency)}>Ajustar reserva</button></div></div>)}
        {hasPendingRelease && !d.slices.some(s => s.currency === pendingCurrency && money(s.amount).gt(0)) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => setReleaseCurrency(pendingCurrency)}>Revisar ajuste pendiente</button>}
        {money(d.firm).gt(money(d.debt ?? "0")) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("excessAmount", money(d.firm).minus(money(d.debt ?? "0")).toString()); openPanel("excess"); }}>Sacar excedente</button>}
        {money(d.firm).lt(money(d.debt ?? "0")) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("coverAmount", money(d.debt ?? "0").minus(money(d.firm)).toString()); setValue("coverBucket", ""); openPanel("cover"); }}>Reservar {d.currency} para pagar</button>}
      </section>}

      {panel === "convertSlice" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); if (sliceCurrency && sliceFromAccount && sliceToAccount) void run(d.id, () => client.bucketConvertPaymentSlice({ bucketId: d.id, sliceCurrency, amount: value("sliceAmount").trim(), rate: value("sliceRate").trim(), fromAccountId: sliceFromAccount, toAccountId: sliceToAccount })); }}>
        <p className="text-sm text-muted-foreground">Registrá una conversión que hiciste entre tus cuentas y actualizá la reserva. Esta acción no paga la tarjeta.</p>
        {field(`Monto (${sliceCurrency})`, "sliceAmount")}{field(`Cotización (1 ${sliceCurrency} = ? ${d.currency})`, "sliceRate")}{accountSelect("Cuenta de origen", "sliceFromAccount", sliceCurrency ? [sliceCurrency] : [], realAccounts.find((account) => account.currency === sliceCurrency)?.id)}{accountSelect("Cuenta de destino", "sliceToAccount", [d.currency], realAccounts.find((account) => account.currency === d.currency)?.id)}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !sliceCurrency || !sliceFromAccount || !sliceToAccount}>{busy ? "Guardando…" : "Registrar cambio"}</button>
      </form>}
      {releaseCurrency && <PaymentReserveDialog key={`${d.id}:${releaseCurrency}`} bucketId={d.id} sourceCurrency={releaseCurrency} client={client}
        onClose={() => setReleaseCurrency(null)} onSaved={() => { onRefresh?.(); void client.bucketDetail({ id: d.id }).then(result => { if (currentId.current === d.id) setDetail(result); }).catch(() => { if (currentId.current === d.id) setError("El ajuste se guardó, pero no pudimos actualizar la reserva. Volvé a abrirla."); }); }} />}

      {panel === "excess" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(d.id, () => client.bucketPaymentWithdrawExcess({ bucketId: d.id, amount: value("excessAmount").trim() })); }}>{field(`Monto a sacar (${d.currency})`, "excessAmount")}<button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Sacar excedente"}</button></form>}
      {panel === "cover" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(d.id, () => client.bucketPaymentCover({ bucketId: d.id, amount: value("coverAmount").trim(), fromBucketId: value("coverBucket") || undefined })); }}><p className="text-sm text-muted-foreground">Asigná fondos en la moneda de la tarjeta desde Para asignar u otro sobre. No convierte reservas ni registra un pago.</p>{field(`Monto a reservar (${d.currency})`, "coverAmount")}<div className="grid gap-1"><label htmlFor="bucket-coverBucket">Sobre de origen (vacío = Para asignar)</label><select id="bucket-coverBucket" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("coverBucket")} onChange={(event) => setValue("coverBucket", event.target.value)}><option value="">Para asignar</option>{otherBuckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div><button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Reservar fondos"}</button></form>}

      <section className="min-w-0 space-y-2 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <h2 className="text-lg font-semibold">Histórico mensual</h2>
        {budget.projected && <p className="text-xs text-muted-foreground">Histórico contable en {d.currency}; las asignaciones fijas se reflejan en el presupuesto de arriba.</p>}
        {d.history.length === 0 ? <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p> : d.history.map((row) => <article key={row.month} className="grid grid-cols-2 gap-2 rounded-xl border p-3 text-sm"><h3 className="col-span-2 font-medium">{row.month.slice(0, 7)}</h3><p>Asignado: {formatCurrency(row.allocated, d.currency)}</p><p>Movido: {formatCurrency(row.transferred, d.currency)}</p><p>Gastado: {formatCurrency(row.spent, d.currency)}</p><p>Disponible: {formatCurrency(row.available, d.currency)}</p></article>)}
      </section>
      <section className="min-w-0 space-y-2 lg:col-start-2">
        <h2 className="text-lg font-semibold">Movimientos</h2>
        <ContextHistoryLink kind="bucket" id={d.id} />
        {d.movements.length === 0 && <p className="text-sm text-muted-foreground">No hay movimientos todavía.</p>}
        {d.movements.map((movement) => {
          const amount = movement.firmDelta ?? movement.reserveDelta;
          const currency = movement.firmDelta !== null ? d.currency : (movement.reserveCurrency ?? d.currency);
          const counterpart = movement.counterpartAccountName ?? movement.counterpartBucketName;
          return <article key={movement.id} className="flex items-center justify-between gap-3 rounded-xl border p-3"><div><p className="font-medium">{MOVEMENT_TYPE_LABELS[movement.type] ?? movement.type}</p>{movement.type === "bucket_exchange" && movement.reserveDelta !== null && movement.firmDelta !== null && <p className="text-xs text-muted-foreground">Reserva: {formatCurrency(movement.reserveDelta, movement.reserveCurrency ?? d.currency)}</p>}<p className="text-sm text-muted-foreground">{new Date(movement.occurredAt).toLocaleDateString("es-AR")}{movement.description ? ` · ${movement.description}` : ""}{counterpart ? ` · ${counterpart}` : ""}</p></div>{amount !== null && <p className="shrink-0 font-semibold tabular-nums">{Number(amount) >= 0 ? "+" : ""}{formatCurrency(amount, currency)}</p>}</article>;
        })}
      </section>
    </section>
  );
}
