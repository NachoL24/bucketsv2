"use client";
import React from "react";
import Link from "next/link";
import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
export function RecurringPanel() {
  const recurringRules = api.recurrentRule.list.useQuery();
  const recurringReminders = api.recurrentRule.listReminders.useQuery({
    status: "pending",
  });
  return (
    <section className="space-y-3" aria-label="Reglas recurrentes y pendientes">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Reglas activas</h2>
          <p className="text-sm text-muted-foreground">
            Pagos y movimientos programados.
          </p>
        </div>
        <Link
          href="/recurrentes?new=1"
          className="rounded-xl border border-input px-3 py-2 text-sm text-primary"
        >
          Nueva regla
        </Link>
      </div>
      {(recurringRules.data ?? [])
        .filter((rule) => rule.active)
        .map((rule) => (
          <Card key={rule.id} className="glass-panel">
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{rule.name}</p>
                <p className="text-sm text-muted-foreground">
                  {formatCurrency(
                    rule.amountExpected.toString(),
                    rule.currency,
                  )}{" "}
                  ·{" "}
                  {rule.frequency === "monthly"
                    ? `día ${rule.dayOfMonth}`
                    : "semanal"}
                </p>
              </div>
              <span className="text-xs text-emerald-400">Activa</span>
            </CardContent>
          </Card>
        ))}
      {recurringRules.data?.filter((rule) => rule.active).length === 0 && (
        <p className="text-sm text-muted-foreground">
          No tenés reglas activas.
        </p>
      )}
      <div className="pt-3">
        <h2 className="text-base font-semibold">Pendientes</h2>
        <p className="text-sm text-muted-foreground">
          Movimientos esperando confirmación.
        </p>
      </div>
      {(recurringReminders.data ?? []).map((reminder) => (
        <Card key={reminder.id} className="border-primary/30 bg-primary/5">
          <CardContent className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate font-medium">{reminder.description}</p>
              <p className="text-sm text-muted-foreground">
                {formatCurrency(
                  reminder.amountExpected.toString(),
                  reminder.currency,
                )}
              </p>
            </div>
            <span className="text-xs text-primary">Pendiente</span>
          </CardContent>
        </Card>
      ))}
      {recurringReminders.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">No tenés pendientes.</p>
      )}
    </section>
  );
}
