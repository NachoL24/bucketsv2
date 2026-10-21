"use client";

import { QueryState } from "@/features/shared/query-state";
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
  if (detail.error) return <QueryState error="No pudimos cargar esta cuenta." onRetry={() => { void detail.refetch(); }} />;
  if (!detail.data) {
    return <p className="text-sm text-destructive">Cuenta no encontrada.</p>;
  }

  const { name, type, currency, balance, movements } = detail.data;

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(16rem,0.7fr)_minmax(0,1.3fr)] lg:items-start">
      <div className="min-w-0 space-y-3 rounded-3xl border bg-card p-5 sm:p-6">
      <Link href="/" className="flex min-h-11 w-fit items-center text-sm text-muted-foreground hover:underline">
        ← Resumen
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{name}</h1>
        <p className="text-sm text-muted-foreground">
          {ACCOUNT_TYPE_LABELS[type] ?? type} · {currency}
        </p>
      </div>

      <Card className="border-0 bg-background/70 shadow-none">
        <CardHeader className="px-0 pb-1 pt-3">
          <CardTitle className="text-sm text-muted-foreground">Saldo actual</CardTitle>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <p className="break-words text-3xl font-semibold tabular-nums tracking-tight">
            {formatCurrency(balance, currency)}
          </p>
        </CardContent>
      </Card>
      </div>

      <section className="flex min-w-0 flex-col gap-3 lg:col-start-2 lg:row-start-1">
        <h2 className="text-lg font-semibold">
          Movimientos
        </h2>
        <Link href={`/historial?accountId=${id}`} className="flex min-h-11 w-fit items-center text-sm text-primary underline underline-offset-2">Buscar y exportar movimientos</Link>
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
                className="flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4"
              >
                <div className="min-w-0 flex flex-col gap-0.5">
                  <span className="text-sm">
                    {MOVEMENT_TYPE_LABELS[m.type] ?? m.type}
                  </span>
                  <span className="break-words text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                    {m.description && ` · ${m.description}`}
                    {counterpart && ` · ${counterpart}`}
                  </span>
                </div>
                <span
                  className={`block max-w-full shrink-0 overflow-x-auto whitespace-nowrap text-sm tabular-nums font-medium sm:max-w-[55%] ${
                    positive ? "text-positive" : "text-destructive"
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
