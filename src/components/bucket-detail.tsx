"use client";

import Link from "next/link";
import { api } from "@/trpc/react";
import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function BucketDetail({ id }: { id: string }) {
  const detail = api.bucket.detail.useQuery({ id });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (!detail.data) {
    return <p className="text-sm text-red-500">Bucket no encontrado.</p>;
  }

  const d = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline w-fit">
        ← Resumen
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p className="text-sm text-muted-foreground">{d.currency}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">
              Disponible
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(d.available, d.currency)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">
              Firme
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(d.firm, d.currency)}
            </p>
          </CardContent>
        </Card>

        {d.slices.map((s) => (
          <Card key={s.currency}>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">
                Reserva · {s.currency}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {formatCurrency(s.amount, s.currency)}
              </p>
            </CardContent>
          </Card>
        ))}

        {d.debt !== null && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">
                Deuda de tarjeta
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {formatCurrency(d.debt, d.currency)}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Movimientos
        </h2>
        {d.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay movimientos todavía.
          </p>
        ) : (
          d.movements.map((m) => {
            // Show firmDelta if present; fall back to reserveDelta with its currency
            const impact = m.firmDelta ?? m.reserveDelta;
            const impactCurrency =
              m.firmDelta !== null
                ? d.currency
                : (m.reserveCurrency ?? d.currency);
            const counterpart =
              m.counterpartAccountName ?? m.counterpartBucketName;
            const positive = impact !== null && Number(impact) >= 0;

            return (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border px-4 py-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm">
                    {MOVEMENT_TYPE_LABELS[m.type] ?? m.type}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                    {m.description && ` · ${m.description}`}
                    {counterpart && ` · ${counterpart}`}
                  </span>
                </div>
                {impact !== null && (
                  <span
                    className={`text-sm tabular-nums font-medium ${
                      positive ? "text-green-600" : "text-red-600"
                    }`}
                  >
                    {positive ? "+" : ""}
                    {formatCurrency(impact, impactCurrency)}
                  </span>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
