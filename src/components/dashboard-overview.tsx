"use client";

import { api } from "@/trpc/react";
import { sum } from "@/lib/money";
import { formatCurrency, ACCOUNT_TYPE_LABELS, BUCKET_TYPE_LABELS } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const CURRENCIES = ["ARS", "USD"] as const;

export function DashboardOverview({ greeting }: { greeting: string }) {
  const overview = api.overview.get.useQuery();

  if (overview.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }

  const accounts = overview.data?.accounts ?? [];
  const buckets = overview.data?.buckets ?? [];

  const totals = CURRENCIES.map((cur) => {
    const real = accounts.filter((a) => a.type !== "credit_card" && a.currency === cur);
    const cards = accounts.filter((a) => a.type === "credit_card" && a.currency === cur);
    return {
      currency: cur,
      hasAny: real.length > 0 || cards.length > 0,
      disponible: sum(real.map((a) => a.balance)).toString(),
      deuda: sum(cards.map((a) => a.balance)).toString(),
      hasCards: cards.length > 0,
    };
  }).filter((t) => t.hasAny);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Resumen</h1>
        {greeting && (
          <p className="text-sm text-muted-foreground">Hola, {greeting}.</p>
        )}
      </div>

      {accounts.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Arrancá creando una cuenta y algunos buckets.
        </p>
      )}

      {totals.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {totals.map((t) => (
            <Card key={t.currency}>
              <CardHeader>
                <CardTitle className="text-sm text-muted-foreground">
                  Disponible · {t.currency}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                <p className="text-2xl font-semibold tabular-nums">
                  {formatCurrency(t.disponible, t.currency)}
                </p>
                {t.hasCards && (
                  <p className="text-sm text-muted-foreground">
                    Deuda de tarjetas: {formatCurrency(t.deuda, t.currency)}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {accounts.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Cuentas</h2>
          {accounts.map((a) => (
            <div
              key={a.id}
              className="flex items-center justify-between rounded-lg border px-4 py-3"
            >
              <span className="text-sm">
                {a.name}{" "}
                <span className="text-muted-foreground">
                  · {ACCOUNT_TYPE_LABELS[a.type]}
                </span>
              </span>
              <span className="text-sm tabular-nums">
                {formatCurrency(a.balance, a.currency)}
                {a.type === "credit_card" && (
                  <span className="ml-1 text-xs text-muted-foreground">deuda</span>
                )}
              </span>
            </div>
          ))}
        </section>
      )}

      {buckets.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Buckets</h2>
          {buckets.map((b) => {
            const ref =
              b.type === "monthly"
                ? b.monthlyBudget
                : b.type === "goal"
                  ? b.goalTarget
                  : null;
            return (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-lg border px-4 py-3"
              >
                <span className="text-sm">
                  {b.name}{" "}
                  <span className="text-muted-foreground">
                    · {BUCKET_TYPE_LABELS[b.type]}
                  </span>
                </span>
                <span className="text-sm tabular-nums">
                  {formatCurrency(b.balance, b.currency)}
                  {ref && (
                    <span className="text-muted-foreground">
                      {" "}
                      / {formatCurrency(ref, b.currency)}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
