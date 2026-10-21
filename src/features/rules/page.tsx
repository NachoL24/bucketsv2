"use client";
import { QueryState } from "@/features/shared/query-state";
import React, { useState } from "react";
import { type FeatureClient, webFeatures } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
export function RulesPage({
  client = webFeatures,
}: {
  client?: FeatureClient;
}) {
  const query = useFeatureQuery(client, "rulesList");
  const options = useFeatureQuery(client, "featureOptions");
  const [editing, setEditing] = useState<string | null>(null);
  const current = query.data?.find((r) => r.id === editing);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<FeatureClient["rulesPreview"]>
  > | null>(null);
  const move =
    typeof window === "undefined"
      ? ""
      : (new URLSearchParams(window.location.search).get("movementId") ?? "");
  const audit = useFeatureQuery(client, "rulesAudit", {
    movementId: move || undefined,
  });
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      query.reload();
      audit.reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }
  const accountOptions = options.data?.accounts.map((a) => (
    <option key={a.id} value={a.id}>
      {a.name} · {a.currency}
    </option>
  ));
  const buckets = options.data?.buckets.map((b) => (
    <option key={b.id} value={b.id}>
      {b.name} · {b.currency}
    </option>
  ));
  const contacts = options.data?.contacts.map((c) => (
    <option key={c.id} value={c.id}>
      {c.name}
    </option>
  ));
  return (
    <section className="space-y-5" aria-label="Reglas de categorización">
      <h1 className="text-2xl font-semibold">Reglas por comercio</h1>
      <QueryState loading={query.loading || options.loading} error={query.error || options.error} onRetry={() => { query.reload(); options.reload(); }} empty={query.data?.length === 0} emptyText="No tenés reglas todavía. Creá una para clasificar tus próximos movimientos." />
      <p>
        Se elige una sola regla: menor prioridad numérica primero; los empates
        conservan orden de creación. Crear o previsualizar una regla nunca crea
        un movimiento.
      </p>
      {(message || query.error || options.error) && (
        <p role="alert">{message || query.error || options.error}</p>
      )}
      <details className="workspace-editor" key={editing ?? "create-rule"} open={editing ? true : undefined}><summary>{editing ? "Editar regla actual" : "Nueva regla"}</summary>
      <form
        key={current?.id ?? "new"}
        className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            await client.rulesSave({
              id: current?.id,
              name: f.get("name"),
              mode: f.get("mode"),
              priority: Number(f.get("priority")),
              enabled: f.has("enabled"),
              conditions: {
                merchantContains: f.get("merchant"),
                accountId: f.get("conditionAccount") || undefined,
                currency: f.get("currency") || undefined,
                minAmount: f.get("min") || undefined,
                maxAmount: f.get("max") || undefined,
                source: f.get("source") || undefined,
              },
              actions: {
                accountId: f.get("account") || undefined,
                bucketId: f.get("bucket") || undefined,
                description: f.get("description") || undefined,
                ownPercent: f.get("percent")
                  ? Number(f.get("percent"))
                  : undefined,
                contactId: f.get("contact") || undefined,
              },
            });
            setEditing(null);
          });
        }}
      >
        <label>
          Nombre
          <input
            className="w-full rounded border p-2"
            name="name"
            required
            defaultValue={current?.name}
          />
        </label>
        <label>
          Comercio contiene
          <input
            className="w-full rounded border p-2"
            name="merchant"
            required
            defaultValue={current?.conditions.merchantContains}
          />
        </label>
        <label>
          Prioridad
          <input
            className="w-full rounded border p-2"
            name="priority"
            type="number"
            min="0"
            max="10000"
            defaultValue={current?.priority ?? 100}
          />
        </label>
        <label>
          Modo
          <select
            name="mode"
            defaultValue={current?.mode ?? "propose"}
            className="w-full rounded border p-2"
          >
            <option value="propose">Proponer para revisar</option>
            <option value="auto">Aplicar al confirmar el movimiento</option>
            <option value="ignore">Ignorar salvo decisión explícita</option>
          </select>
        </label>
        <label>
          Condición de cuenta
          <select
            name="conditionAccount"
            defaultValue={current?.conditions.accountId}
            className="w-full rounded border p-2"
          >
            <option value="">Cualquiera</option>
            {accountOptions}
          </select>
        </label>
        <label>
          Condición de moneda
          <select
            name="currency"
            defaultValue={current?.conditions.currency}
            className="w-full rounded border p-2"
          >
            <option value="">Cualquiera</option>
            <option>ARS</option>
            <option>USD</option>
          </select>
        </label>
        <label>
          Mínimo
          <input
            name="min"
            defaultValue={current?.conditions.minAmount}
            inputMode="decimal"
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Máximo
          <input
            name="max"
            defaultValue={current?.conditions.maxAmount}
            inputMode="decimal"
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Fuente
          <input
            name="source"
            defaultValue={current?.conditions.source}
            placeholder="web, notification, mcp…"
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Acción: cuenta
          <select
            name="account"
            defaultValue={current?.actions.accountId}
            className="w-full rounded border p-2"
          >
            <option value="">Conservar</option>
            {accountOptions}
          </select>
        </label>
        <label>
          Acción: bucket
          <select
            name="bucket"
            defaultValue={current?.actions.bucketId}
            className="w-full rounded border p-2"
          >
            <option value="">Conservar</option>
            {buckets}
          </select>
        </label>
        <label>
          Descripción normalizada
          <input
            name="description"
            defaultValue={current?.actions.description}
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Porcentaje propio (vacío = conservar)
          <input
            name="percent"
            type="number"
            step="0.0001"
            min="0.0001"
            max="100"
            defaultValue={current?.actions.ownPercent}
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Contacto que debe el resto
          <select
            name="contact"
            defaultValue={current?.actions.contactId}
            className="w-full rounded border p-2"
          >
            <option value="">Sin cambio</option>
            {contacts}
          </select>
        </label>
        <label>
          <input
            name="enabled"
            type="checkbox"
            defaultChecked={current?.enabled ?? true}
          />{" "}
          Activa
        </label>
        <button disabled={busy} className="rounded border p-2">
          {current ? "Guardar cambios" : "Crear regla"}
        </button>
        {current && (
          <button type="button" onClick={() => setEditing(null)}>
            Cancelar edición
          </button>
        )}
      </form></details>
      {query.data?.map((r) => (
        <article key={r.id} className="rounded border p-3">
          <p>
            {r.name} · prioridad {r.priority} · {r.mode} ·{" "}
            {r.enabled ? "activa" : "desactivada"}
          </p>
          <button onClick={() => setEditing(r.id)} className="underline">
            Editar o desactivar
          </button>
        </article>
      ))}
      <h2 className="font-semibold">Previsualizar sin registrar</h2>
      <form
        className="flex flex-wrap gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const a = options.data?.accounts.find(
            (a) => a.id === f.get("account"),
          );
          void run(async () => {
            setPreview(
              await client.rulesPreview(
                a?.type === "credit_card"
                  ? {
                      type: "credit_expense",
                      accountToId: a.id,
                      bucketId: f.get("bucket"),
                      amountTo: f.get("amount"),
                      description: f.get("description"),
                    }
                  : {
                      type: "expense",
                      accountFromId: a?.id,
                      amountFrom: f.get("amount"),
                      description: f.get("description"),
                    },
              ),
            );
          });
        }}
      >
        <label>
          Cuenta
          <select name="account" required className="rounded border p-2">
            <option value="">Elegí cuenta</option>
            {accountOptions}
          </select>
        </label>
        <label>
          Bucket para tarjeta
          <select name="bucket" className="rounded border p-2">
            <option value="">Elegí bucket</option>
            {buckets}
          </select>
        </label>
        <label>
          Comercio
          <input name="description" required className="rounded border p-2" />
        </label>
        <label>
          Importe
          <input
            name="amount"
            required
            inputMode="decimal"
            className="rounded border p-2"
          />
        </label>
        <button className="rounded border p-2" disabled={busy}>
          Previsualizar
        </button>
      </form>
      {preview && (
        <p role="status">
          {preview.explanation}{" "}
          {preview.summary &&
            `Cuenta ${preview.summary.account}, bucket ${preview.summary.bucket}, parte propia ${preview.summary.ownAmount} ${preview.summary.currency}`}
        </p>
      )}
      {audit.data && audit.data.length > 0 && (
        <section aria-label="Auditoría de clasificación">
          <h2 className="font-semibold">Historial de clasificación</h2>
          {audit.data.map((a) => (
            <p key={a.id}>
              {new Date(a.createdAt).toLocaleString("es-AR")} · {a.name} ·{" "}
              {a.reason}
            </p>
          ))}
        </section>
      )}
      <details className="workspace-editor" open={move ? true : undefined}>
      <summary>Corregir un gasto ya registrado</summary>
      <p>
        Conserva cuenta, total y fecha. Cambia categoría/parte propia con
        auditoría. No admite gastos con cuotas o recuperos ya cobrados.
      </p>
      <form
        className="grid gap-3 rounded border p-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(() =>
            client.rulesCorrect({
              movementId: f.get("movementId"),
              bucketId: f.get("bucket"),
              ownAmount: f.get("own") || undefined,
              contactId: f.get("contact") || undefined,
              description: f.get("description") || undefined,
              reason: f.get("reason"),
              rate: f.get("rate") || undefined,
            }),
          );
        }}
      >
        <label>
          ID del movimiento
          <input
            name="movementId"
            defaultValue={move}
            required
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Categoría
          <select name="bucket" required className="w-full rounded border p-2">
            <option value="">Elegí bucket</option>
            {buckets}
          </select>
        </label>
        <label>
          Mi parte (vacío = total)
          <input
            name="own"
            inputMode="decimal"
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Contacto
          <select name="contact" className="w-full rounded border p-2">
            <option value="">No compartido</option>
            {contacts}
          </select>
        </label>
        <label>
          Descripción
          <input name="description" className="w-full rounded border p-2" />
        </label>
        <label>
          Motivo obligatorio
          <input name="reason" required className="w-full rounded border p-2" />
        </label>
        <label>
          Tasa ARS/USD si cruza moneda
          <input
            name="rate"
            inputMode="decimal"
            className="w-full rounded border p-2"
          />
        </label>
        <button disabled={busy} className="rounded border p-2">
          Confirmar reclasificación
        </button>
      </form>
      </details>
    </section>
  );
}
