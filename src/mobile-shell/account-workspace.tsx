import { ContextHistoryLink } from "@/features/movements/context-history-link";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { type AccountAction } from "@/components/account-card";
import { ACCOUNT_TYPE_LABELS, formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { money } from "@/lib/money";

type Currency = "ARS" | "USD";
type AccountType = "bank" | "wallet" | "cash" | "credit_card";

export type NativeAccountDetailDto = {
  id: string;
  name: string;
  type: AccountType;
  currency: Currency;
  balance: string;
  movements: Array<{
    id: string;
    type: string;
    occurredAt: string;
    description: string | null;
    amount: string;
    currency: Currency;
    counterpartAccountName: string | null;
    counterpartBucketName: string | null;
  }>;
};

export type NativeReconciliationDto = {
  accountId: string;
  currency: Currency;
  computedBalance: string;
  lastAdjustment: { id: string; occurredAt: string; description: string | null; delta: string } | null;
  latestBankSnapshot: {
    id: string;
    observedBalance: string;
    computedBalance: string;
    difference: string;
    status: string;
    observedAt: string;
    notes: string | null;
  } | null;
};

export type NativeAccountClient = {
  accountCreate(input: {
    name: string;
    type: Exclude<AccountType, "credit_card">;
    currency: Currency;
    initialBalance?: string;
  }): Promise<unknown>;
  accountCreateCreditCard(input: {
    name: string;
    currency: Currency;
    paymentBucketName?: string;
  }): Promise<unknown>;
  accountDetail(input: { id: string }): Promise<NativeAccountDetailDto>;
  accountUpdate(input: { id: string; name: string }): Promise<unknown>;
  accountArchive(input: { id: string }): Promise<unknown>;
  accountSetBalance(input: { id: string; targetBalance: string }): Promise<unknown>;
  accountGetReconciliation(input: { id: string }): Promise<NativeReconciliationDto>;
  accountReconcile(input: {
    id: string;
    observedBalance: string;
    observedAt?: Date;
    notes?: string;
  }): Promise<unknown>;
};

export function NativeAccountCreate({
  client,
  onCreated,
}: {
  client: Pick<NativeAccountClient, "accountCreate" | "accountCreateCreditCard">;
  onCreated?: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("bank");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [initialBalance, setInitialBalance] = useState("");
  const [paymentBucketName, setPaymentBucketName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (type === "credit_card") {
        await client.accountCreateCreditCard({
          name: name.trim(),
          currency,
          paymentBucketName: paymentBucketName.trim() || undefined,
        });
      } else {
        await client.accountCreate({
          name: name.trim(),
          type,
          currency,
          initialBalance: initialBalance.trim() || undefined,
        });
      }
      setName("");
      setInitialBalance("");
      setPaymentBucketName("");
      onCreated?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear la cuenta.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border p-4">
      <button type="button" className="min-h-11 font-semibold" aria-expanded={open} onClick={() => setOpen((value) => !value)}>Nueva cuenta</button>
      {open && <form className="mt-4 grid gap-3" onSubmit={submit}>
        <div className="grid gap-1"><label htmlFor="native-account-name">Nombre</label><input id="native-account-name" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></div>
        <div className="grid gap-1"><label htmlFor="native-account-type">Tipo</label><select id="native-account-type" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={type} onChange={(event) => setType(event.target.value as AccountType)}>{Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <div className="grid gap-1"><label htmlFor="native-account-currency">Moneda</label><select id="native-account-currency" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={currency} onChange={(event) => setCurrency(event.target.value as Currency)}><option value="ARS">ARS</option><option value="USD">USD</option></select></div>
        {type === "credit_card" ? (
          <div className="grid gap-1"><label htmlFor="native-payment-bucket">Bucket de pago (opcional)</label><input id="native-payment-bucket" className="min-h-11 rounded-xl border bg-background px-3 text-base" value={paymentBucketName} onChange={(event) => setPaymentBucketName(event.target.value)} /></div>
        ) : (
          <div className="grid gap-1"><label htmlFor="native-initial-balance">Saldo inicial (opcional)</label><input id="native-initial-balance" className="min-h-11 rounded-xl border bg-background px-3 text-base" inputMode="decimal" value={initialBalance} onChange={(event) => setInitialBalance(event.target.value)} /><p className="text-sm text-muted-foreground">El saldo se registra como ajuste y queda disponible para asignar.</p></div>
        )}
        {type === "credit_card" && <p className="text-sm text-muted-foreground">Se va a crear automáticamente su bucket de pago.</p>}
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground" disabled={busy}>{busy ? "Creando…" : "Crear cuenta"}</button>
      </form>}
    </section>
  );
}

export function NativeAccountDetail({
  client,
  id,
  onBack,
  onRefresh,
  onArchive,
  initialAction,
}: {
  client: NativeAccountClient;
  id: string;
  onBack?: () => void;
  onRefresh?: () => void;
  onArchive?: () => void;
  initialAction?: AccountAction;
}) {
  const [detail, setDetail] = useState<NativeAccountDetailDto | null>(null);
  const [loadError, setLoadError] = useState<{ accountId: string; message: string } | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [action, setAction] = useState<"rename" | "adjust" | "reconcile" | null>(null);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [name, setName] = useState("");
  const [targetBalance, setTargetBalance] = useState("");
  const [observedBalance, setObservedBalance] = useState("");
  const [notes, setNotes] = useState("");
  const [reconciliation, setReconciliation] = useState<NativeReconciliationDto | null>(null);
  const [reconciliationError, setReconciliationError] = useState<{ accountId: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<{ accountId: string; message: string } | null>(null);
  const currentAccountId = useRef(id);
  currentAccountId.current = id;
  const currentClient = useRef(client);
  currentClient.current = client;
  const accountIdentityVersion = useRef(0);
  const detailRequestVersion = useRef(0);
  const reconciliationRequest = useRef(0);
  const actionForm = useRef<HTMLFormElement>(null);
  const initialActionHandled = useRef(false);
  const detailClient = useRef<NativeAccountClient | null>(null);

  useEffect(() => {
    initialActionHandled.current = false;
    detailClient.current = null;
    accountIdentityVersion.current += 1;
    detailRequestVersion.current += 1;
    reconciliationRequest.current += 1;
    setDetail(null);
    setLoadError(null);
    setAction(null);
    setMoreActionsOpen(false);
    setName("");
    setTargetBalance("");
    setObservedBalance("");
    setNotes("");
    setReconciliation(null);
    setReconciliationError(null);
    setActionError(null);
    setBusy(false);
  }, [client, id]);

  useEffect(() => {
    const currentIdentityVersion = accountIdentityVersion.current;
    const requestVersion = ++detailRequestVersion.current;
    let active = true;
    setLoadError(null);
    void client.accountDetail({ id }).then((result) => {
      if (active && currentAccountId.current === id && currentClient.current === client && accountIdentityVersion.current === currentIdentityVersion && detailRequestVersion.current === requestVersion) { detailClient.current = client; setDetail(result); }
    }).catch((error: unknown) => {
      if (active && currentAccountId.current === id && currentClient.current === client && accountIdentityVersion.current === currentIdentityVersion && detailRequestVersion.current === requestVersion) {
        setLoadError({ accountId: id, message: error instanceof Error ? error.message : "No se pudo cargar la cuenta." });
      }
    });
    return () => {
      active = false;
      if (detailRequestVersion.current === requestVersion) detailRequestVersion.current += 1;
    };
  }, [client, id, refreshVersion]);

  const reload = async () => {
    onRefresh?.();
    setRefreshVersion((value) => value + 1);
  };

  const submitAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail || detail.id !== id || detail.id !== currentAccountId.current || currentClient.current !== client || !action) return;
    const requestVersion = accountIdentityVersion.current;
    const accountId = detail.id;
    setBusy(true);
    setActionError(null);
    try {
      if (action === "rename") {
        await client.accountUpdate({ id: accountId, name: name.trim() });
      } else if (action === "adjust") {
        await client.accountSetBalance({ id: accountId, targetBalance: targetBalance.trim() });
      } else {
        await client.accountReconcile({
          id: accountId,
          observedBalance: observedBalance.trim(),
          notes: notes.trim() || undefined,
        });
      }
      if (currentAccountId.current !== accountId || currentClient.current !== client || accountIdentityVersion.current !== requestVersion) return;
      setAction(null);
      setName("");
      setTargetBalance("");
      setObservedBalance("");
      setNotes("");
      await reload();
    } catch (error) {
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === requestVersion) {
        setActionError({ accountId, message: error instanceof Error ? error.message : "No se pudo guardar el cambio." });
      }
    } finally {
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === requestVersion) setBusy(false);
    }
  };

  const openReconciliation = useCallback(async () => {
    if (!detail || detail.id !== id || detail.id !== currentAccountId.current || currentClient.current !== client) return;
    const accountId = detail.id;
    const currentIdentityVersion = accountIdentityVersion.current;
    const requestVersion = ++reconciliationRequest.current;
    setAction("reconcile");
    setReconciliation(null);
    setReconciliationError(null);
    try {
      const result = await client.accountGetReconciliation({ id: accountId });
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === currentIdentityVersion && reconciliationRequest.current === requestVersion) setReconciliation(result);
    } catch (error) {
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === currentIdentityVersion && reconciliationRequest.current === requestVersion) {
        setReconciliationError({ accountId, message: error instanceof Error ? error.message : "No se pudo cargar la conciliación." });
      }
    }
  }, [client, detail, id]);

  const archive = useCallback(async () => {
    if (!detail || detail.id !== id || detail.id !== currentAccountId.current || currentClient.current !== client || !window.confirm(`¿Archivar ${detail.name}?`)) return;
    const accountId = detail.id;
    const requestVersion = accountIdentityVersion.current;
    setBusy(true);
    setActionError(null);
    try {
      await client.accountArchive({ id: accountId });
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === requestVersion) onArchive?.();
    } catch (error) {
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === requestVersion) {
        setActionError({ accountId, message: error instanceof Error ? error.message : "No se pudo archivar la cuenta." });
      }
    } finally {
      if (currentAccountId.current === accountId && currentClient.current === client && accountIdentityVersion.current === requestVersion) setBusy(false);
    }
  }, [client, detail, id, onArchive]);

  useEffect(() => {
    if (!initialAction || !detail || detail.id !== id || detailClient.current !== client || initialActionHandled.current) return;
    initialActionHandled.current = true;
    if (initialAction === "rename") { setName(detail.name); setAction("rename"); }
    if (initialAction === "adjust" && detail.type !== "credit_card") { setTargetBalance(detail.balance); setAction("adjust"); }
    if (initialAction === "reconcile" && detail.type !== "credit_card") void openReconciliation();
    if (initialAction === "archive") void archive();
  }, [archive, client, detail, id, initialAction, openReconciliation]);

  useEffect(() => {
    if (action) actionForm.current?.querySelector<HTMLInputElement>("input, select, textarea")?.focus();
  }, [action]);

  if (loadError?.accountId === id) return <section role="alert" className="space-y-3"><p>{loadError.message}</p><button type="button" onClick={() => setRefreshVersion((value) => value + 1)}>Reintentar</button></section>;
  const currentDetail = detail?.id === id ? detail : null;
  if (!currentDetail) return <p role="status">Cargando cuenta…</p>;

  const isRealAccount = currentDetail.type !== "credit_card";
  let previewDifference: ReturnType<typeof money> | null = null;
  if (reconciliation && observedBalance.trim()) {
    try {
      previewDifference = money(observedBalance.trim()).minus(money(reconciliation.computedBalance));
    } catch {
      previewDifference = null;
    }
  }
  return (
    <section className="grid gap-5 lg:grid-cols-[minmax(16rem,0.7fr)_minmax(0,1.3fr)] lg:items-start" aria-label={`Detalle de ${currentDetail.name}`}>
      <header className="min-w-0 space-y-3 rounded-3xl border bg-card p-5 sm:p-6">
        {onBack && <button type="button" className="min-h-11 underline" onClick={onBack}>← Cuentas</button>}
        <h1 className="text-2xl font-semibold">{currentDetail.name}</h1>
        <p className="text-sm text-muted-foreground">{ACCOUNT_TYPE_LABELS[currentDetail.type]} · {currentDetail.currency}</p>
        <p className="break-words text-3xl font-semibold tabular-nums tracking-tight">{formatCurrency(currentDetail.balance, currentDetail.currency)}</p>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {isRealAccount && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => { setAction("adjust"); setTargetBalance(currentDetail.balance); }}>Ajustar saldo</button>}
        {isRealAccount && <button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => void openReconciliation()}>Reconciliar</button>}
      </div>
      <div className="rounded-2xl border bg-background/70 p-3">
        <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left font-medium" aria-expanded={moreActionsOpen} aria-controls="account-secondary-actions" onClick={() => setMoreActionsOpen((open) => !open)}>
          Más acciones <span aria-hidden="true" className={`text-muted-foreground transition-transform ${moreActionsOpen ? "rotate-180" : ""}`}>⌄</span>
        </button>
        {moreActionsOpen && <div id="account-secondary-actions" className="mt-2 grid gap-2 sm:grid-cols-2">
          <button type="button" className="min-h-11 rounded-xl border px-3 text-left" onClick={() => { setMoreActionsOpen(false); setAction("rename"); setName(currentDetail.name); }}>Renombrar</button>
          <button type="button" className="min-h-11 rounded-xl border px-3 text-left" disabled={busy} onClick={() => void archive()}>Archivar</button>
        </div>}
      </div>
      </header>

      {actionError?.accountId === id && <p role="alert" className="lg:col-start-1">{actionError.message}</p>}

      {action && (
        <form ref={actionForm} className="space-y-3 rounded-2xl border bg-card p-4 lg:col-start-1" onSubmit={submitAction}>
          {action === "rename" && <div className="space-y-1"><label htmlFor="account-name">Nombre</label><input id="account-name" className="min-h-11 w-full rounded-xl border bg-background px-3" value={name} onChange={(event) => setName(event.target.value)} required /></div>}
          {action === "adjust" && <div className="space-y-1"><label htmlFor="account-target-balance">Saldo real</label><input id="account-target-balance" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" inputMode="decimal" value={targetBalance} onChange={(event) => setTargetBalance(event.target.value)} required /><p className="text-sm text-muted-foreground">Se registra el ajuste necesario para llegar a ese saldo.</p></div>}
          {action === "reconcile" && <>
            {reconciliationError?.accountId === id && <p role="alert">{reconciliationError.message}</p>}
            {!reconciliation && !reconciliationError && <p role="status">Cargando conciliación…</p>}
            {reconciliation && <div className="space-y-1 rounded-xl bg-muted/40 p-3 text-sm" aria-live="polite">
              <p>Saldo calculado: {formatCurrency(reconciliation.computedBalance, reconciliation.currency)}</p>
              {reconciliation.latestBankSnapshot && <p>
                Última reconciliación: {reconciliation.latestBankSnapshot.status === "resolved"
                  ? "Cuadra"
                  : `Diferencia: ${formatCurrency(reconciliation.latestBankSnapshot.difference, reconciliation.currency)} · Abierta`}
                {reconciliation.latestBankSnapshot.notes ? ` · ${reconciliation.latestBankSnapshot.notes}` : ""}
              </p>}
              <p>La diferencia se registra como conciliación, sin modificar los movimientos.</p>
              {previewDifference && <p>
                {previewDifference.isZero()
                  ? "Todo en orden: la conciliación se va a marcar como resuelta."
                  : `La diferencia queda registrada como abierta: ${formatCurrency(previewDifference.toString(), reconciliation.currency)}.`}
              </p>}
            </div>}
            <div className="space-y-1"><label htmlFor="account-observed-balance">Saldo del banco</label><input id="account-observed-balance" className="min-h-11 w-full rounded-xl border bg-background px-3 text-base" inputMode="decimal" value={observedBalance} onChange={(event) => setObservedBalance(event.target.value)} required /></div>
            <div className="space-y-1"><label htmlFor="account-reconciliation-notes">Notas</label><textarea id="account-reconciliation-notes" className="min-h-20 w-full rounded-xl border bg-background px-3 py-2 text-base" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} /></div>
          </>}
          <div className="flex gap-2"><button type="button" className="min-h-11 rounded-xl border px-3" onClick={() => setAction(null)}>Cancelar</button><button type="submit" className="min-h-11 rounded-xl bg-primary px-3 text-primary-foreground" disabled={busy || (action === "reconcile" && !reconciliation)}>{busy ? "Guardando…" : action === "adjust" ? "Guardar ajuste" : action === "reconcile" ? "Guardar conciliación" : "Guardar nombre"}</button></div>
        </form>
      )}

      <div className="min-w-0 space-y-3 lg:col-start-2 lg:row-span-3 lg:row-start-1">
        <h2 className="text-lg font-semibold">Movimientos de la cuenta</h2>
        <ContextHistoryLink kind="account" id={currentDetail.id} />
        {currentDetail.movements.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay movimientos.</p>}
        {currentDetail.movements.map((movement) => (
          <article key={movement.id} className="rounded-2xl border p-3">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-medium">{movement.description || MOVEMENT_TYPE_LABELS[movement.type] || movement.type}</p><p className="text-sm text-muted-foreground">{MOVEMENT_TYPE_LABELS[movement.type] || movement.type} · {new Date(movement.occurredAt).toLocaleDateString("es-AR")}</p>{(movement.counterpartAccountName || movement.counterpartBucketName) && <p className="text-xs text-muted-foreground">{movement.counterpartAccountName ?? movement.counterpartBucketName}</p>}</div><p className="shrink-0 font-semibold tabular-nums">{formatCurrency(movement.amount, movement.currency)}</p></div>
          </article>
        ))}
      </div>
    </section>
  );
}
