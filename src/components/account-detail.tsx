"use client";

import Link from "next/link";
import { api } from "@/trpc/react";
import {
  formatCurrency,
  ACCOUNT_TYPE_LABELS,
  MOVEMENT_TYPE_LABELS,
} from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function AccountDetail({ id }: { id: string }) {
  const detail = api.account.detail.useQuery({ id });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (!detail.data) {
    return <p className="text-sm text-red-500">Cuenta no encontrada.</p>;
  }

  const { name, type, currency, balance, movements } = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline w-fit">
        ← Resumen
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{name}</h1>
        <p className="text-sm text-muted-foreground">
          {ACCOUNT_TYPE_LABELS[type] ?? type} · {currency}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm text-muted-foreground">Saldo</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-2xl font-semibold tabular-nums">
            {formatCurrency(balance, currency)}
          </p>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Movimientos
        </h2>
        <Link href={`/historial?accountId=${id}`} className="text-sm text-primary underline">Buscar y exportar movimientos</Link>
        {movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay movimientos todavía.
          </p>
        ) : (
          movements.map((m) => {
            const positive = Number(m.amount) >= 0;
            const counterpart = m.counterpartAccountName ?? m.counterpartBucketName;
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
                <span
                  className={`text-sm tabular-nums font-medium ${
                    positive ? "text-green-600" : "text-red-600"
                  }`}
                >
                  {positive ? "+" : ""}
                  {formatCurrency(m.amount, m.currency)}
                </span>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
