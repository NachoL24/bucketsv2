"use client";
import React, { useState } from "react";
import { type FeatureClient, webFeatures } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
import { formatCurrency } from "@/lib/format";
export function InstallmentsPage({
  client = webFeatures,
}: {
  client?: FeatureClient;
}) {
  const query = useFeatureQuery(client, "installmentList");
  const options = useFeatureQuery(client, "featureOptions");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      query.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-5" aria-label="Compras en cuotas">
      <h1 className="text-2xl font-semibold">Cuotas y compromisos</h1>
      <p>
        Las cuotas proyectadas no generan deuda. Confirmá cada cargo cuando
        aparezca en el resumen. El pago de la tarjeta se registra por separado.
      </p>
      {(error || query.error || options.error) && (
        <p role="alert">{error || query.error || options.error}</p>
      )}
      <details className="workspace-editor"><summary>Nueva compra en cuotas</summary>
      <form
        className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(() =>
            client.installmentCreate({
              cardId: f.get("cardId"),
              bucketId: f.get("bucketId"),
              description: f.get("description"),
              total: f.get("total"),
              count: Number(f.get("count")),
              firstNumber: Number(f.get("firstNumber")),
              firstDueDate: f.get("firstDueDate"),
            }),
          );
        }}
      >
        <label>
          Tarjeta
          <select name="cardId" required className="w-full rounded border p-2">
            <option value="">Elegí tarjeta</option>
            {options.data?.accounts
              .filter((a) => a.type === "credit_card")
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currency}
                </option>
              ))}
          </select>
        </label>
        <label>
          Categoría
          <select
            name="bucketId"
            required
            className="w-full rounded border p-2"
          >
            <option value="">Elegí bucket</option>
            {options.data?.buckets.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {b.currency}
              </option>
            ))}
          </select>
        </label>
        <label>
          Compra
          <input
            name="description"
            required
            maxLength={500}
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Total de la compra (moneda de la tarjeta)
          <input
            name="total"
            required
            inputMode="decimal"
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Cuotas totales
          <input
            name="count"
            type="number"
            min="1"
            max="120"
            defaultValue="3"
            required
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Primera cuota a registrar
          <input
            name="firstNumber"
            type="number"
            min="1"
            defaultValue="1"
            required
            className="w-full rounded border p-2"
          />
        </label>
        <label>
          Fecha de esa primera cuota
          <input
            name="firstDueDate"
            type="date"
            required
            className="w-full rounded border p-2"
          />
        </label>
        <button className="rounded border p-2" disabled={busy}>
          Crear proyección
        </button>
      </form></details>
      {query.loading && <p role="status">Cargando cuotas…</p>}
      <h2 className="font-semibold">Compromisos pendientes por mes</h2>
      {query.data?.projection.length === 0 && (
        <p>No hay compromisos pendientes.</p>
      )}
      {query.data?.projection.map((p) => (
        <p key={`${p.month}-${p.currency}`}>
          {p.month} · {formatCurrency(p.total, p.currency)}
        </p>
      ))}
      {query.data?.series.map((s) => (
        <article key={s.id} className="space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">
            {s.description} · {s.card}
          </h2>
          <p>
            Total {formatCurrency(s.total, s.currency)} · pendiente de registrar{" "}
            {formatCurrency(s.remaining, s.currency)}
          </p>
          <a
            className="underline"
            href={`/historial?accountId=${s.cardId}&installments=true`}
          >
            Ver movimientos registrados
          </a>
          {s.items.map((item) => (
            <div key={item.id} className="installment-item">
              <p>
                Cuota {item.number}/{s.count} · {item.dueDate} ·{" "}
                {formatCurrency(item.amount, s.currency)} ·{" "}
                {item.status === "planned"
                  ? "Proyectada"
                  : item.status === "confirmed"
                    ? "Registrada"
                    : "Cancelada"}
              </p>
              {item.status === "planned" && (
                <div className="installment-controls">
                  <details className="installment-action"><summary>Registrar cargo de esta cuota</summary>
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void run(() =>
                        client.installmentConfirm({
                          id: item.id,
                          existingMovementId:
                            f.get("existingMovementId") || undefined,
                          rate: f.get("rate") || undefined,
                          occurredAt: new Date(
                            `${f.get("occurredDate")}T12:00:00`,
                          ).toISOString(),
                        }),
                      );
                    }}
                  >
                    <label>
                      Fecha del cargo
                      <input
                        name="occurredDate"
                        type="date"
                        required
                        defaultValue={item.dueDate}
                        className="rounded border p-2"
                      />
                    </label>
                    <label>
                      Vincular movimiento existente (ID, opcional)
                      <input
                        name="existingMovementId"
                        className="rounded border p-2"
                      />
                    </label>
                    <label>
                      Tasa ARS/USD si cruza moneda
                      <input
                        name="rate"
                        inputMode="decimal"
                        className="rounded border p-2"
                      />
                    </label>
                    <button className="rounded border p-2" disabled={busy}>
                      Confirmar cargo de esta cuota
                    </button>
                  </form></details>
                  <details className="installment-secondary"><summary>Cambiar fecha de esta cuota</summary>
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void run(() =>
                        client.installmentDate({
                          id: item.id,
                          dueDate: f.get("date"),
                          reason: f.get("reason"),
                        }),
                      );
                    }}
                  >
                    <label>
                      Nueva fecha
                      <input
                        type="date"
                        name="date"
                        required
                        className="rounded border p-2"
                      />
                    </label>
                    <label>
                      Motivo
                      <input
                        name="reason"
                        required
                        maxLength={500}
                        className="rounded border p-2"
                      />
                    </label>
                    <button className="rounded border p-2" disabled={busy}>
                      Cambiar fecha
                    </button>
                  </form></details>
                </div>
              )}
            </div>
          ))}
          <details className="installment-secondary"><summary>Modificar compromisos pendientes</summary>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(() =>
                client.installmentChange({
                  id: s.id,
                  reason: f.get("reason"),
                  dueDate: f.get("date") || undefined,
                }),
              );
            }}
          >
            <label>
              Motivo
              <input
                name="reason"
                required
                maxLength={500}
                className="rounded border p-2"
              />
            </label>
            <label>
              Adelantar pendientes a fecha (vacío = cancelar proyección)
              <input name="date" type="date" className="rounded border p-2" />
            </label>
            <button className="rounded border p-2" disabled={busy}>
              Actualizar compromisos pendientes
            </button>
          </form></details>
          <details>
            <summary>Auditoría de cambios</summary>
            {s.events.map((event) => (
              <p key={event.id}>
                {new Date(event.createdAt).toLocaleString("es-AR")} ·{" "}
                {(
                  {
                    created: "Proyección creada",
                    confirmed: "Cargo registrado",
                    date_changed: "Fecha modificada",
                    accelerated: "Compromisos adelantados",
                    cancelled: "Proyección cancelada",
                  } as Record<string, string>
                )[event.kind] ?? event.kind}{" "}
                ·{" "}
                {event.detail &&
                typeof event.detail === "object" &&
                !Array.isArray(event.detail) &&
                typeof event.detail.reason === "string"
                  ? event.detail.reason
                  : ""}
              </p>
            ))}
          </details>
        </article>
      ))}
    </section>
  );
}
