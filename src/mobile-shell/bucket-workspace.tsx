import React, { useEffect, useMemo, useState } from "react";

import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { money } from "@/lib/money";
import { FondearForm } from "@/features/buckets/funding-form";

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

export type NativeBucketClient = {
  bucketDetail(input: { id: string }): Promise<NativeBucketDetailDto>;
  bucketCreate(input: { name: string; currency: Currency; monthlyTarget?: string; goalTarget?: string; goalDeadline?: string }): Promise<unknown>;
  bucketUpdate(input: { id: string; name?: string; monthlyTarget?: string; goalTarget?: string; goalDeadline?: string | null }): Promise<unknown>;
  bucketArchive(input: { id: string }): Promise<unknown>;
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
    <section className="rounded-2xl border p-4">
      <button type="button" className="min-h-11 font-semibold" aria-expanded={open} onClick={() => setOpen((value) => !value)}>Nuevo bucket</button>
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [panel, setPanel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fundAmount, setFundAmount] = useState("");

  useEffect(() => {
    let active = true;
    setLoadError(null);
    void client.bucketDetail({ id }).then((result) => { if (active) setDetail(result); }).catch((cause: unknown) => {
      if (active) setLoadError(cause instanceof Error ? cause.message : "No se pudo cargar el bucket.");
    });
    return () => { active = false; };
  }, [client, id, attempt]);

  const availableCurrencies = useMemo(() => [...new Set(accounts.map((account) => account.currency))], [accounts]);
  const realAccounts = accounts.filter((account) => account.type !== "credit_card");
  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const value = (key: string) => values[key] ?? "";
  const reload = () => { onRefresh?.(); setAttempt((version) => version + 1); };
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await operation(); setPanel(null); setValues({}); setFundAmount(""); reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo guardar el cambio."); }
    finally { setBusy(false); }
  };

  if (loadError) return <section role="alert" className="space-y-3"><p>{loadError}</p><button type="button" onClick={() => setAttempt((version) => version + 1)}>Reintentar</button></section>;
  if (!detail) return <p role="status">Cargando bucket…</p>;
  const d = detail;
  const isMultiCurrency = availableCurrencies.length > 1;
  const foreignFunding = d.funding.filter((funding) => funding.sourceCurrency !== d.currency);
  const otherBuckets = buckets.filter((bucket) => bucket.currency === d.currency && bucket.id !== d.id && !bucket.isPaymentBucket);
  const openPanel = (next: string) => {
    setError(null);
    setPanel((current) => current === next ? null : next);
    if (next === "edit") {
      setValue("name", d.name); setValue("monthlyTarget", d.monthlyTarget ?? ""); setValue("goalTarget", d.goalTarget ?? ""); setValue("goalDeadline", d.goalDeadline ?? "");
    }
  };

  const archive = async () => {
    if (!window.confirm(`¿Archivar ${d.name}?`)) return;
    setBusy(true); setError(null);
    try { await client.bucketArchive({ id: d.id }); onArchive?.(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo archivar el bucket."); }
    finally { setBusy(false); }
  };

  const field = (label: string, key: string, inputMode: "decimal" | "text" = "decimal") => (
    <div className="grid gap-1" key={key}><label htmlFor={`bucket-${key}`}>{label}</label><input id={`bucket-${key}`} className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" inputMode={inputMode} value={value(key)} onChange={(event) => setValue(key, event.target.value)} /></div>
  );
  const accountSelect = (label: string, key: string, currencies: Currency[], seed?: string) => (
    <div className="grid gap-1" key={key}><label htmlFor={`bucket-${key}`}>{label}</label><select id={`bucket-${key}`} className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value(key) || seed || ""} onChange={(event) => setValue(key, event.target.value)}><option value="">Elegí una cuenta</option>{realAccounts.filter((account) => currencies.includes(account.currency)).map((account) => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}</select></div>
  );
  return (
    <section className="space-y-5" aria-label={`Detalle de ${d.name}`}>
      <header className="space-y-2">
        {onBack && <button type="button" className="min-h-11 underline" onClick={onBack}>← Buckets</button>}
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p className="text-sm text-muted-foreground">{d.currency}{d.isPaymentBucket ? " · pago de tarjeta" : ""}</p>
        <p className="text-2xl font-semibold tabular-nums">{formatCurrency(d.available, d.currency)}</p>
        {d.isPaymentBucket && <p className="text-sm text-muted-foreground">Firme: {formatCurrency(d.firm, d.currency)} · Deuda: {formatCurrency(d.debt ?? "0", d.currency)}</p>}
      </header>
      {error && <p role="alert">{error}</p>}

      {!d.isPaymentBucket && <ActionPanel title="Fondear" open={panel === "fund"} onToggle={() => openPanel("fund")}>
        <FondearForm bucketCurrency={d.currency} isMultiCurrency={isMultiCurrency} accounts={accounts} amount={fundAmount} setAmount={setFundAmount} isPending={busy} onSubmit={(payload) => { void run(() => client.bucketFund({ bucketId: d.id, ...payload })); }} />
      </ActionPanel>}

      {!d.isPaymentBucket && <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openPanel("edit")}>Editar</button>
        <button type="button" className="min-h-11 rounded-xl border px-3" disabled={busy} onClick={() => void archive()}>Archivar</button>
        <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openPanel("withdraw")}>Devolver a Para asignar</button>
        <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openPanel("reassign")}>Reasignar a otro bucket</button>
        {foreignFunding.length > 0 && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => openPanel("convert")}>Convertir reserva</button>}
      </div>}

      {panel === "edit" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketUpdate({ id: d.id, name: value("name").trim() || undefined, monthlyTarget: value("monthlyTarget").trim() || undefined, goalTarget: value("goalTarget").trim() || undefined, goalDeadline: value("goalDeadline") || null })); }}>
        {field("Nombre del bucket", "name", "text")}{field("Meta mensual", "monthlyTarget")}{field("Meta objetivo", "goalTarget")}
        <div className="grid gap-1"><label htmlFor="bucket-goalDeadline">Fecha objetivo</label><input id="bucket-goalDeadline" type="date" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("goalDeadline")} onChange={(event) => setValue("goalDeadline", event.target.value)} /></div>
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Guardar bucket"}</button>
      </form>}

      {panel === "withdraw" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketWithdraw({ bucketId: d.id, sourceCurrency: value("withdrawCurrency") as Currency, amount: value("withdrawAmount").trim() })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-withdrawCurrency">Moneda de origen</label><select id="bucket-withdrawCurrency" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("withdrawCurrency") || d.currency} onChange={(event) => setValue("withdrawCurrency", event.target.value)}>{d.funding.map((funding) => <option key={funding.sourceCurrency} value={funding.sourceCurrency}>{funding.sourceCurrency} disponible: {formatCurrency(funding.amount, funding.sourceCurrency)}</option>)}</select></div>
        {field("Monto a devolver", "withdrawAmount")}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Devolver"}</button>
      </form>}

      {panel === "reassign" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketReassign({ fromId: d.id, toId: value("toBucketId"), amount: value("reassignAmount").trim() })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-toBucketId">Bucket destino</label><select id="bucket-toBucketId" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("toBucketId")} onChange={(event) => setValue("toBucketId", event.target.value)}><option value="">Elegí un bucket</option>{otherBuckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div>
        {field("Monto a reasignar", "reassignAmount")}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !value("toBucketId")}>{busy ? "Guardando…" : "Reasignar"}</button>
      </form>}

      {panel === "convert" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketConvert({ bucketId: d.id, sourceCurrency: value("convertCurrency") as Currency, amount: value("convertAmount").trim(), rate: value("convertRate").trim(), fromAccountId: value("fromAccount"), toAccountId: value("toAccount") })); }}>
        <div className="grid gap-1"><label htmlFor="bucket-convertCurrency">Moneda reservada</label><select id="bucket-convertCurrency" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("convertCurrency") || foreignFunding[0]?.sourceCurrency || ""} onChange={(event) => setValue("convertCurrency", event.target.value)}>{foreignFunding.map((row) => <option key={row.sourceCurrency} value={row.sourceCurrency}>{row.sourceCurrency}</option>)}</select></div>
        {field("Monto a convertir", "convertAmount")}{field(`Cotización (1 ${value("convertCurrency") || foreignFunding[0]?.sourceCurrency} = ? ${d.currency})`, "convertRate")}
        {accountSelect("Cuenta de origen", "fromAccount", foreignFunding.map((row) => row.sourceCurrency), realAccounts.find((account) => account.currency === (value("convertCurrency") || foreignFunding[0]?.sourceCurrency))?.id)}
        {accountSelect("Cuenta de destino", "toAccount", [d.currency], realAccounts.find((account) => account.currency === d.currency)?.id)}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !value("fromAccount") || !value("toAccount")}>{busy ? "Guardando…" : "Convertir reserva"}</button>
      </form>}

      {d.isPaymentBucket && <section className="space-y-3 rounded-2xl border p-4">
        <h2 className="font-semibold">Reserva de pago</h2>
        {d.slices.map((slice) => <article key={slice.currency} className="space-y-2 rounded-xl border p-3"><p>{formatCurrency(slice.amount, slice.currency)} sin convertir</p><div className="flex flex-wrap gap-2"><button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("sliceCurrency", slice.currency); setValue("sliceAmount", slice.amount); setValue("sliceRate", d.fxRateUsdArs ?? ""); openPanel("convertSlice"); }}>Convertir</button>{money(d.firm).gte(money(d.debt ?? "0")) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("releaseCurrency", slice.currency); setValue("releaseAmount", slice.amount); openPanel("releaseSlice"); }}>Liberar</button>}</div></article>)}
        {money(d.firm).gt(money(d.debt ?? "0")) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("excessAmount", money(d.firm).minus(money(d.debt ?? "0")).toString()); openPanel("excess"); }}>Sacar excedente</button>}
        {money(d.firm).lt(money(d.debt ?? "0")) && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setValue("coverAmount", money(d.debt ?? "0").minus(money(d.firm)).toString()); setValue("coverBucket", otherBuckets[0]?.id ?? ""); openPanel("cover"); }}>Cubrir faltante</button>}
      </section>}

      {panel === "convertSlice" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketConvertPaymentSlice({ bucketId: d.id, sliceCurrency: value("sliceCurrency") as Currency, amount: value("sliceAmount").trim(), rate: value("sliceRate").trim(), fromAccountId: value("sliceFromAccount"), toAccountId: value("sliceToAccount") })); }}>
        {field(`Monto (${value("sliceCurrency")})`, "sliceAmount")}{field(`Cotización (1 ${value("sliceCurrency")} = ? ${d.currency})`, "sliceRate")}{accountSelect("Cuenta de origen", "sliceFromAccount", [value("sliceCurrency") as Currency])}{accountSelect("Cuenta de destino", "sliceToAccount", [d.currency])}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy || !value("sliceFromAccount") || !value("sliceToAccount")}>{busy ? "Guardando…" : "Convertir reserva"}</button>
      </form>}
      {panel === "releaseSlice" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketPaymentReleaseForeignSlice({ bucketId: d.id, sourceCurrency: value("releaseCurrency") as Currency, amount: value("releaseAmount").trim() })); }}>{field(`Monto a liberar (${value("releaseCurrency")})`, "releaseAmount")}<button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Devolver a Para asignar"}</button></form>}
      {panel === "excess" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketPaymentWithdrawExcess({ bucketId: d.id, amount: value("excessAmount").trim() })); }}>{field(`Monto a sacar (${d.currency})`, "excessAmount")}<button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Sacar excedente"}</button></form>}
      {panel === "cover" && <form className="space-y-3 rounded-2xl border p-4" onSubmit={(event) => { event.preventDefault(); void run(() => client.bucketPaymentCover({ bucketId: d.id, amount: value("coverAmount").trim(), fromBucketId: value("coverBucket") || undefined })); }}>{field(`Monto a cubrir (${d.currency})`, "coverAmount")}<div className="grid gap-1"><label htmlFor="bucket-coverBucket">Sobre de origen (vacío = Para asignar)</label><select id="bucket-coverBucket" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={value("coverBucket")} onChange={(event) => setValue("coverBucket", event.target.value)}><option value="">Para asignar</option>{otherBuckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}</select></div><button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Guardando…" : "Cubrir faltante"}</button></form>}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Histórico mensual</h2>
        {d.history.length === 0 ? <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p> : d.history.map((row) => <article key={row.month} className="grid grid-cols-2 gap-2 rounded-xl border p-3 text-sm"><h3 className="col-span-2 font-medium">{row.month.slice(0, 7)}</h3><p>Asignado: {formatCurrency(row.allocated, d.currency)}</p><p>Movido: {formatCurrency(row.transferred, d.currency)}</p><p>Gastado: {formatCurrency(row.spent, d.currency)}</p><p>Disponible: {formatCurrency(row.available, d.currency)}</p></article>)}
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Movimientos</h2>
        {d.movements.length === 0 && <p className="text-sm text-muted-foreground">No hay movimientos todavía.</p>}
        {d.movements.map((movement) => {
          const amount = movement.firmDelta ?? movement.reserveDelta;
          const currency = movement.firmDelta !== null ? d.currency : (movement.reserveCurrency ?? d.currency);
          const counterpart = movement.counterpartAccountName ?? movement.counterpartBucketName;
          return <article key={movement.id} className="flex items-center justify-between gap-3 rounded-xl border p-3"><div><p className="font-medium">{MOVEMENT_TYPE_LABELS[movement.type] ?? movement.type}</p><p className="text-sm text-muted-foreground">{new Date(movement.occurredAt).toLocaleDateString("es-AR")}{movement.description ? ` · ${movement.description}` : ""}{counterpart ? ` · ${counterpart}` : ""}</p></div>{amount !== null && <p className="shrink-0 font-semibold tabular-nums">{Number(amount) >= 0 ? "+" : ""}{formatCurrency(amount, currency)}</p>}</article>;
        })}
      </section>
    </section>
  );
}
