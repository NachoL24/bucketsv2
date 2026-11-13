"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { isCapacitorClient, shouldQueueOffline } from "@/lib/offline/submit";
import {
  IndexedDbOutboxRepository,
  type OfflineMovementPayload,
  type OutboxEntry,
} from "@/lib/offline/outbox";
import { api } from "@/trpc/react";
import { RecoveriesPanel } from "@/features/recoveries/panel";
import { RecurringPanel } from "@/features/recurring/panel";
import { RuleReview } from "@/features/rules/review";
import { webFeatures } from "@/features/shared/client";
import {
  SharedMovementForm,
  type MovementCommandTransport,
  type MovementFormType,
} from "./shared-form";
import type { MovementCreateCommand, MovementOptions } from "./command";
import { createMovementFeatureClient, movementOptionsSchema } from "./transport";
import { ReverseCardPayment } from "./card-payment";
import { FxRepairDialog } from "./fx-repair";

type MovementType =
  | "income"
  | "expense"
  | "transfer"
  | "exchange"
  | "bucket_exchange"
  | "credit_expense"
  | "credit_payment"
  | "contact_expense";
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
const MOVEMENT_LABELS: Record<string, string> = {
  ...SELECTABLE_TYPE_LABELS,
  purchase_refund: "Reintegro de compra",
  adjustment: "Ajuste de saldo",
  bucket_transfer: "Transferencia de sobre",
};

const movementClient = createMovementFeatureClient(webFeatures);

export function MovimientosPage({ dedicated = false, userId }: { dedicated?: boolean; userId?: string }) {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();
  const recent = api.movement.list.useQuery();
  const contacts = api.contact.list.useQuery();
  const [pendingOffline, setPendingOffline] = useState<OutboxEntry[]>([]);
  const [createMode, setCreateMode] = useState(dedicated);
  const [initialType, setInitialType] = useState<"income" | "expense" | "transfer" | "contact_expense" | "credit_payment">("expense");
  const [displayType, setDisplayType] = useState<MovementFormType>("expense");
  const [activeTab, setActiveTab] = useState<"movements" | "recurring">("movements");
  const [repairId, setRepairId] = useState<string | null>(null);
  const [ruleReview, setRuleReview] = useState<{
    command: MovementCreateCommand;
    decision: Awaited<ReturnType<typeof webFeatures.rulesPreview>>;
  } | null>(null);

  useEffect(() => {
    const selected = new URLSearchParams(window.location.search).get("type")
      ?? new URLSearchParams(window.location.search).get("new");
    if (selected === "income" || selected === "expense" || selected === "transfer" || selected === "contact_expense" || selected === "credit_payment") {
      setInitialType(selected);
      setDisplayType(selected);
      setCreateMode(true);
    }
  }, []);

  useEffect(() => {
    if (!isCapacitorClient() || !userId) return;
    const outbox = new IndexedDbOutboxRepository();
    const refresh = () => void outbox.pending(userId).then(setPendingOffline);
    refresh();
    window.addEventListener("online", refresh);
    const interval = window.setInterval(refresh, 1500);
    return () => {
      window.removeEventListener("online", refresh);
      window.clearInterval(interval);
    };
  }, [userId]);

  const create = api.movement.create.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.overview.get.invalidate(), utils.movement.list.invalidate()]);
      toast.success("Movimiento cargado");
    },
    onError: () => {},
  });
  const del = api.movement.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.overview.get.invalidate(), utils.movement.list.invalidate()]);
      toast.success("Movimiento borrado");
    },
    onError: (error) => toast.error(error.message),
  });

  const outbox = useMemo(() => new IndexedDbOutboxRepository(), []);
  async function enqueue(payload: MovementCreateCommand) {
    if (!userId) throw new Error("No se puede guardar sin una sesión autenticada.");
    await outbox.enqueue({
      clientMutationId: payload.clientMutationId,
      payload: payload as unknown as OfflineMovementPayload,
      createdAt: new Date().toISOString(),
    }, userId);
    setPendingOffline(await outbox.pending(userId));
  }
  async function submit(command: MovementCreateCommand): Promise<"saved" | "queued"> {
    const isOnline = typeof navigator === "undefined" || navigator.onLine;
    const queue = (message: string) => shouldQueueOffline({
      isCapacitor: isCapacitorClient(),
      online: isOnline,
      message,
    });
    if (queue("")) {
      if (!userId) throw new Error("No se puede guardar sin una sesión autenticada.");
      await enqueue(command);
      toast.success("Guardado localmente; se sincroniza al volver internet.");
      return "queued";
    }
    try {
      await create.mutateAsync(command as Parameters<typeof create.mutateAsync>[0]);
      if (userId) {
        try { await outbox.markSynced(command.clientMutationId, userId); } catch { /* Online commands do not need an outbox row. */ }
      }
      return "saved";
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Error de red";
      if (queue(message)) {
        await enqueue(command);
        toast.success("Guardado localmente; se sincroniza al volver internet.");
        return "queued";
      }
      throw cause;
    }
  }

  const transport: MovementCommandTransport = {
    create: submit,
    previewRules: (command) => movementClient.previewRules(command),
  };
  const optionsStatus = overview.isPending || contacts.isPending
    ? "loading"
    : overview.isError || contacts.isError
      ? "error"
      : "ready";
  const movementOptionsResult = useMemo(() => overview.data && contacts.data
    ? movementOptionsSchema.safeParse({
        accounts: overview.data.accounts,
        buckets: overview.data.buckets,
        contacts: contacts.data.map(({ id, name }) => ({ id, name })),
        fxRateUsdArs: overview.data.fxRateUsdArs,
        toAssign: overview.data.toAssign,
      })
    : null, [overview.data, contacts.data]);
  const movementOptions: MovementOptions | null = movementOptionsResult?.success
    ? movementOptionsResult.data
    : null;
  const realAccounts = overview.data?.accounts.filter((account) => account.type !== "credit_card") ?? [];

  async function reviewPendingRule(bypass: boolean) {
    if (!ruleReview) return;
    try {
      await submit(bypass
        ? { ...ruleReview.command, ruleMode: "bypass" }
        : {
            ...ruleReview.command,
            confirmedRuleId: ruleReview.decision.chosen?.id,
            confirmedRuleVersion: ruleReview.decision.chosen?.version,
          });
      setRuleReview(null);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "No se pudo registrar.");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {repairId && <FxRepairDialog exchangeId={repairId} client={webFeatures} onClose={() => setRepairId(null)} onSaved={() => { void utils.overview.get.invalidate(); void utils.movement.list.invalidate(); }} />}
      {ruleReview && <RuleReview
        decision={ruleReview.decision}
        onApply={() => void reviewPendingRule(false)}
        onBypass={() => void reviewPendingRule(true)}
        onCancel={() => setRuleReview(null)}
      />}

      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-primary">{createMode ? "Nueva carga" : "Registro financiero"}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{createMode ? SELECTABLE_TYPE_LABELS[displayType] : "Movimientos"}</h1>
        </div>
        {createMode
          ? <Link href={dedicated ? "/" : "/movimientos"} className="rounded-xl border border-input px-3 py-2 text-sm text-muted-foreground">Volver</Link>
          : <Link href="/contactos" className="rounded-xl border border-input px-3 py-2 text-sm text-muted-foreground md:hidden">Contactos</Link>}
      </div>

      {!createMode && <div className="grid grid-cols-2 gap-1 rounded-xl border border-input bg-background/30 p-1" role="tablist" aria-label="Movimientos y recurrentes">
        <button type="button" role="tab" aria-selected={activeTab === "movements"} onClick={() => setActiveTab("movements")} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${activeTab === "movements" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>Movimientos</button>
        <button type="button" role="tab" aria-selected={activeTab === "recurring"} onClick={() => setActiveTab("recurring")} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${activeTab === "recurring" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>Recurrentes</button>
      </div>}

      {createMode && <SharedMovementForm
        key={initialType}
        paymentClient={webFeatures}
        ownerId={userId}
        options={movementOptions}
        optionsStatus={optionsStatus}
        onRefresh={() => { void overview.refetch(); void contacts.refetch(); void recent.refetch(); }}
        transport={transport}
        initialType={initialType}
        onTypeChange={setDisplayType}
      />}

      {!dedicated && activeTab === "movements" && <RecoveriesPanel realAccounts={realAccounts} />}
      {!dedicated && activeTab === "recurring" && <RecurringPanel />}

      {!dedicated && activeTab === "movements" && <div className="flex flex-col gap-2">
        {pendingOffline.length > 0 && <section className="space-y-2" aria-label="Movimientos pendientes de sincronización">
          <h2 className="text-sm font-medium text-primary">Pendientes de sincronización</h2>
          {pendingOffline.map((entry) => {
            const payload = entry.payload;
            const amount = [payload.amountTo, payload.amountFrom, payload.amount].find((value): value is string => typeof value === "string");
            const accountId = [payload.accountToId, payload.accountFromId].find((value): value is string => typeof value === "string");
            const currency = overview.data?.accounts.find((account) => account.id === accountId)?.currency;
            const occurredAt = typeof payload.occurredAt === "string" ? payload.occurredAt : entry.createdAt;
            const status = entry.status === "failed" ? "Error; se reintentará" : "Pendiente";
            return <Card key={entry.clientMutationId} className="glass-panel border-primary/40"><CardContent className="grid gap-2 p-4 sm:flex sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{MOVEMENT_LABELS[payload.type] ?? payload.type}{typeof payload.description === "string" ? ` · ${payload.description}` : ""}</p>
                {entry.lastError?.includes("Regla pendiente de revisión") && <button type="button" onClick={() => {
                  const command = payload as unknown as MovementCreateCommand;
                  void movementClient.previewRules(command).then((decision) => setRuleReview({ command, decision })).catch(() => toast.error("Conectate para revisar la regla."));
                }}>Revisar regla pendiente</button>}
                <p className="text-xs text-primary">{status} · {new Date(occurredAt).toLocaleDateString("es-AR")}</p>
              </div>
              {amount && <p className="shrink-0 text-sm font-semibold tabular-nums">{currency ? formatCurrency(amount, currency) : amount}</p>}
            </CardContent></Card>;
          })}
        </section>}

        <div className="flex justify-between"><h2 className="text-sm font-medium text-muted-foreground">Últimos movimientos</h2><Link href="/historial" className="text-sm text-primary underline">Buscar y exportar historial</Link></div>
        {recent.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando movimientos…</p>}
        {recent.isError && <p role="alert" className="text-sm text-destructive">No se pudieron cargar los movimientos.</p>}
        {(recent.data ?? []).length === 0 && pendingOffline.length === 0 && !recent.isPending && <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>}
        {(recent.data ?? []).map((movement) => {
          const amount = movement.amountTo ?? movement.amountFrom;
          const currency = movement.currencyTo ?? movement.currencyFrom;
          return <Card key={movement.id} className="glass-panel"><CardContent className="grid gap-3 p-4 sm:flex sm:items-center sm:justify-between">
            <div className="min-w-0"><p className="break-words text-sm font-medium">{MOVEMENT_LABELS[movement.type] ?? movement.type}{movement.description ? ` · ${movement.description}` : ""}</p><p className="text-xs text-muted-foreground">{new Date(movement.occurredAt).toLocaleDateString("es-AR")}</p></div>
            <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
              {amount && currency && <div className="text-right"><p className="text-sm tabular-nums">{formatCurrency(amount, currency)}</p>{movement.aRecuperar && <p className="text-xs text-primary">Parte original a cargo del contacto: {formatCurrency(movement.aRecuperar, currency)}</p>}</div>}
              {movement.source === "card_payment" && movement.type === "credit_payment" ? <ReverseCardPayment movementId={movement.id} client={webFeatures} onSaved={() => { void overview.refetch(); void recent.refetch(); }} /> : movement.source.startsWith("card_payment") ? <span className="text-xs text-muted-foreground">Ajuste auditado del pago</span> : movement.source === "payment_reserve_release" ? <span className="text-xs text-muted-foreground">Ajuste de reserva auditado · sin deshacer</span> : movement.source === "recovery_cancellation" ? <span className="text-xs text-muted-foreground">Cancelación auditada · sin deshacer</span> : <Button variant="ghost" size="sm" disabled={del.isPending} onClick={() => del.mutate({ id: movement.id })}>Borrar</Button>}
              {movement.type === "exchange" && <Button variant="outline" size="sm" onClick={() => setRepairId(movement.id)}>Convertir asignaciones</Button>}
            </div>
          </CardContent></Card>;
        })}
      </div>}
    </div>
  );
}
