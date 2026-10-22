"use client";
import { QueryState } from "@/features/shared/query-state";
import React, { useState } from "react";
import { type FeatureClient, webFeatures } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
import { formatCurrency } from "@/lib/format";
import { ScopedSettlement } from "./scoped-settlement";
export function ContactsWorkspace({
  client = webFeatures,
}: {
  client?: FeatureClient;
}) {
  const [id, setId] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (new URLSearchParams(window.location.search).get("contactId") ?? ""),
  );
  const query = useFeatureQuery(client, "contactsWorkspace", {
    contactId: id || undefined,
  });
  const options = useFeatureQuery(client, "featureOptions");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      query.reload();
      options.reload();
      setRequestId(crypto.randomUUID());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo completar.");
    } finally {
      setBusy(false);
    }
  }
  const contact = query.data?.contacts.find((c) => c.id === id);
  return (
    <section className="space-y-5" aria-label="Cuenta corriente por contacto">
      <h1 className="text-2xl font-semibold">Cuenta corriente compartida</h1>
      <QueryState loading={query.loading || options.loading} error={query.error || options.error} onRetry={() => { query.reload(); options.reload(); }} empty={query.data?.contacts.length === 0} emptyText="No tenés contactos todavía. Podés agregarlos desde Contactos." />
      {(error || query.error || options.error) && (
        <p role="alert">{error || query.error || options.error}</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            const c = await client.contactsCreate({ name: f.get("name") });
            setId(c.id);
          });
        }}
        className="flex flex-wrap gap-3"
      >
        <label>
          Nuevo contacto
          <input
            name="name"
            required
            maxLength={120}
            className="rounded border p-2"
          />
        </label>
        <button disabled={busy} className="rounded border p-2">
          Crear contacto
        </button>
      </form>
      <label>
        Elegí contacto
        <select
          className="w-full rounded border p-2"
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">Todos</option>
          {query.data?.contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {query.data?.contacts
        .filter((c) => !id || c.id === id)
        .map((c) => (
          <article className="space-y-2 rounded-xl border p-4" key={c.id}>
            <button
              className="font-semibold underline"
              onClick={() => setId(c.id)}
            >
              {c.name}
            </button>
            {c.balances.map((b) => (
              <p key={b.currency}>
                {b.currency} · te debe {formatCurrency(b.credit, b.currency)} ·
                le debés {formatCurrency(b.debt, b.currency)} · neto{" "}
                {formatCurrency(b.net, b.currency)}
              </p>
            ))}
          </article>
        ))}
      {contact && (
        <>
          {query.data?.detail?.selection && <ScopedSettlement key={`${id}-${requestId}`} selection={query.data.detail.selection}
            accounts={options.data?.accounts ?? []} contactId={id} requestId={requestId} busy={busy}
            submit={(input) => run(() => client.contactsSettle(input))} />}
          {query.data?.detail?.entries.some((e) => e.kind === "adjustment" && !e.sourceMovementId && !e.settlementId && !e.reversesEntryId) &&
            <section className="rounded border p-4" aria-label="Ajustes manuales fuera de la selección">
              <h2 className="font-semibold">Ajustes manuales fuera de la selección</h2>
              <p>Estos asientos no se concilian al liquidar gastos identificados. Aunque sumen cero, su historia sigue pendiente de revisión; conservá sus importes y motivos.</p>
              {query.data.detail.entries.filter((e) => e.kind === "adjustment" && !e.sourceMovementId && !e.settlementId && !e.reversesEntryId).map((e) =>
                <p key={e.id}>{new Date(e.createdAt).toLocaleString("es-AR")} · {e.description ?? "Sin descripción"} · {formatCurrency(e.amount, e.currency)}</p>)}
            </section>}
          <h2 className="font-semibold">Liquidar o compensar</h2>
          <p>
            El cobro/pago debe coincidir con el sentido del neto. Primero se
            compensan las deudas recíprocas en la moneda elegida; sólo el
            importe transferido modifica la cuenta real. No se compensan ARS con
            USD.
          </p>
          <form
            key={`${id}-${requestId}`}
            className="grid gap-3 rounded border p-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const direction = f.get("direction");
              void run(() =>
                client.contactsSettle({
                  contactId: id,
                  currency: f.get("currency"),
                  direction,
                  amount: direction === "offset" ? undefined : f.get("amount"),
                  accountId:
                    direction === "offset" ? undefined : f.get("account"),
                  netMutual: f.has("net"),
                  reason: f.get("reason"),
                  clientMutationId: requestId,
                }),
              );
            }}
          >
            <label>
              Moneda
              <select name="currency" className="rounded border p-2">
                <option>ARS</option>
                <option>USD</option>
              </select>
            </label>
            <label>
              Operación
              <select name="direction" className="rounded border p-2">
                <option value="receive">Recibí dinero</option>
                <option value="pay">Pagué al contacto</option>
                <option value="offset">
                  Sólo compensar, sin transferencia
                </option>
              </select>
            </label>
            <label>
              Importe realmente transferido
              <input
                name="amount"
                inputMode="decimal"
                className="w-full rounded border p-2"
              />
            </label>
            <label>
              Cuenta real
              <select name="account" className="w-full rounded border p-2">
                <option value="">Elegí cuenta</option>
                {options.data?.accounts
                  .filter((a) => a.type !== "credit_card")
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.currency}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Motivo
              <input
                name="reason"
                required
                maxLength={500}
                className="w-full rounded border p-2"
              />
            </label>
            <label>
              <input type="checkbox" name="net" required /> Confirmo la
              compensación de las deudas recíprocas en esta moneda
            </label>
            <button disabled={busy} className="rounded border p-2">
              Confirmar liquidación
            </button>
          </form>
          <details>
            <summary>Saldo inicial manual</summary>
            <p>
              No modifica cuentas. No cargues aquí recuperos que vas a migrar.
            </p>
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(() =>
                  client.contactsOpening({
                    contactId: id,
                    currency: f.get("currency"),
                    amount: f.get("amount"),
                    direction: f.get("direction"),
                    reason: f.get("reason"),
                  }),
                );
              }}
            >
              <label>
                Moneda
                <select name="currency">
                  <option>ARS</option>
                  <option>USD</option>
                </select>
              </label>
              <label>
                Sentido
                <select name="direction">
                  <option value="credit">Me debe</option>
                  <option value="debt">Le debo</option>
                </select>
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
              <label>
                Motivo
                <input name="reason" required className="rounded border p-2" />
              </label>
              <button disabled={busy}>Registrar saldo inicial</button>
            </form>
          </details>
          <h2 className="font-semibold">Historial inmutable</h2>
          {query.data?.detail?.entries.map((entry) => (
            <article className="rounded border p-3" key={entry.id}>
              <p>
                {new Date(entry.createdAt).toLocaleString("es-AR")} ·{" "}
                {entry.description ?? "Asiento"} ·{" "}
                {formatCurrency(entry.amount, entry.currency)}
              </p>
              <p>
                Saldo luego del evento:{" "}
                {formatCurrency(entry.balanceAfter, entry.currency)}
              </p>
              {entry.sourceMovementId && (
                <a
                  className="underline"
                  href={`/historial?q=${entry.sourceMovementId}`}
                >
                  Movimiento relacionado
                </a>
              )}
              {entry.kind === "adjustment" &&
                !entry.sourceMovementId &&
                !entry.settlementId &&
                !entry.reversesEntryId && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void run(() =>
                        client.contactsReverseOpening({
                          id: entry.id,
                          reason: f.get("reason"),
                        }),
                      );
                    }}
                  >
                    <label>
                      Motivo de reversión
                      <input
                        name="reason"
                        required
                        className="rounded border p-2"
                      />
                    </label>
                    <button disabled={busy}>
                      Compensar este saldo inicial
                    </button>
                  </form>
                )}
            </article>
          ))}
          <h2 className="font-semibold">Liquidaciones y contramovimientos</h2>
          {query.data?.detail?.settlements.map((s) => (
            <article className="rounded border p-3" key={s.id}>
              <p>
                {s.direction === "pay"
                  ? "Pago"
                  : s.direction === "receive"
                    ? "Cobro"
                    : s.direction === "offset"
                      ? "Compensación"
                      : "Reversión"}{" "}
                · {formatCurrency(s.amount, s.currency)} · {s.reason}{" "}
                {s.reversedAt && "· revertida"}
                {s.scoped && ` · Sólo gastos seleccionados · compensación ${formatCurrency(s.offset ?? "0", s.currency)}`}
              </p>
              {s.direction !== "reverse" && !s.reversedAt && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(() =>
                      client.contactsReverse({
                        id: s.id,
                        reason: f.get("reason"),
                        clientMutationId: requestId,
                      }),
                    );
                  }}
                >
                  <p>
                    Registra hoy la devolución/contramovimiento en la misma
                    cuenta. Conserva el cobro/pago original.
                  </p>
                  <label>
                    Motivo
                    <input
                      name="reason"
                      required
                      className="rounded border p-2"
                    />
                  </label>
                  <button className="rounded border p-2" disabled={busy}>
                    Revertir liquidación explícitamente
                  </button>
                </form>
              )}
            </article>
          ))}
        </>
      )}
      <h2 className="font-semibold">Recuperos históricos sin contacto</h2>
      <p>
        Cada migración requiere elegir contacto y confirmar. Conserva el gasto y
        sus cobros; no mueve dinero.
      </p>
      {query.data?.legacy.map((m) => (
        <form
          key={m.id}
          className="rounded border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(() =>
              client.contactsMigrate({
                movementId: m.id,
                contactId: f.get("contact"),
              }),
            );
          }}
        >
          <p>
            {m.description ?? m.sharedWith} · {m.currency} · original{" "}
            {m.initial}, pendiente {m.remaining}
          </p>
          <label>
            Contacto
            <select name="contact" required className="rounded border p-2">
              <option value="">Elegí contacto</option>
              {query.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy} className="rounded border p-2">
            Confirmar migración de este recupero
          </button>
        </form>
      ))}
    </section>
  );
}
