"use client";
import React from "react";
import { RecoveryCancellation } from "./cancellation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/trpc/react";
import { money } from "@/lib/money";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
const selectClass =
  "h-11 rounded-xl border border-input bg-background/40 px-3 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function recoveryRequestKey(id: string, amount: string, accountId: string) {
  return `buckets-recovery-request:${JSON.stringify([id, money(amount).toString(), accountId])}`;
}

export function RecoveriesPanel({
  realAccounts,
}: {
  realAccounts: { id: string; name: string; currency: string }[];
}) {
  const utils = api.useUtils();
  const cancel = api.recovery.cancel.useMutation();
  const cancelled = api.recovery.list.useQuery({ status: "cancelled" });
  const recoveries = api.recovery.list.useQuery();
  const [recoveryAmounts, setRecoveryAmounts] = useState<
    Record<string, string>
  >({});
  const [recoveryAccounts, setRecoveryAccounts] = useState<
    Record<string, string>
  >({});
  const recoveryRequestIds = useRef(new Map<string, string>());
  const recover = api.recovery.settle.useMutation({
    onSuccess: async (result, variables) => {
      const requestKey = recoveryRequestKey(
        variables.recoveryId,
        variables.amount,
        variables.accountToId,
      );
      recoveryRequestIds.current.delete(requestKey);
      sessionStorage.removeItem(requestKey);
      await Promise.all([
        utils.recovery.list.invalidate(),
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
        utils.bucket.detail.invalidate(),
        utils.account.detail.invalidate(),
        utils.contact.list.invalidate(),
        utils.contact.detail.invalidate(),
      ]);
      setRecoveryAmounts({});
      setRecoveryAccounts({});
      toast.success(
        result.allocationReason === "missing_fx"
          ? "Cobro registrado en Para asignar. Falta la cotización para calcular la reserva de tarjeta."
          : result.paymentBucketId
            ? `Cobro registrado: ${formatCurrency(result.reservedAmount, result.currency)} reservados; ${formatCurrency(result.unallocatedAmount, result.currency)} en Para asignar.`
            : "Recuperación registrada",
        { position: "top-right" },
      );
    },
    onError: (e) => toast.error(e.message),
  });

  function registerRecovery(
    recoveryId: string,
    amount: string,
    accountToId: string,
  ) {
    try {
      const requestKey = recoveryRequestKey(recoveryId, amount, accountToId);
      const clientMutationId =
        recoveryRequestIds.current.get(requestKey) ??
        sessionStorage.getItem(requestKey) ??
        crypto.randomUUID();
      recoveryRequestIds.current.set(requestKey, clientMutationId);
      sessionStorage.setItem(requestKey, clientMutationId);
      recover.mutate({ recoveryId, amount, accountToId, clientMutationId });
    } catch {
      toast.error(
        "No se pudo preparar el cobro. Revisá el importe y volvé a intentar.",
      );
    }
  }

  if (!recoveries.data?.length && !cancelled.data?.length) return null;
  return (
    <section className="space-y-3" aria-label="Dinero a recuperar">
      <div>
        <h2 className="text-base font-semibold">A recuperar</h2>
        <p className="text-sm text-muted-foreground">
          Registrá cuando te devuelvan dinero de un gasto compartido.
        </p>
      </div>
      {recoveries.data?.map((recovery) => {
        const amount = recovery.amount.toString();
        const currency = recovery.currency;
        const realAccountsForRecovery = realAccounts.filter(
          (account) => account.currency === currency,
        );
        const selectedAccount = recoveryAccounts[recovery.id] ?? "";
        const enteredAmount = recoveryAmounts[recovery.id] ?? amount;
        return (
          <Card key={recovery.id} className="glass-panel">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {recovery.movement.sharedWith ?? "Gasto compartido"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {recovery.movement.description || "Sin descripción"}
                  </p>
                </div>
                <p className="shrink-0 font-semibold tabular-nums text-primary">
                  Pendiente {formatCurrency(amount, currency)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`recovery-amount-${recovery.id}`}>
                    Importe recibido
                  </Label>
                  <Input
                    id={`recovery-amount-${recovery.id}`}
                    inputMode="decimal"
                    value={enteredAmount}
                    onChange={(e) =>
                      setRecoveryAmounts((current) => ({
                        ...current,
                        [recovery.id]: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`recovery-account-${recovery.id}`}>
                    Ingresó en
                  </Label>
                  <select
                    id={`recovery-account-${recovery.id}`}
                    className={selectClass}
                    value={selectedAccount}
                    onChange={(e) =>
                      setRecoveryAccounts((current) => ({
                        ...current,
                        [recovery.id]: e.target.value,
                      }))
                    }
                  >
                    <option value="">Elegí una cuenta</option>
                    {realAccountsForRecovery.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name} ({account.currency})
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type="button"
                  disabled={
                    recover.isPending || cancel.isPending || !selectedAccount || !enteredAmount
                  }
                  onClick={() =>
                    registerRecovery(
                      recovery.id,
                      enteredAmount,
                      selectedAccount,
                    )
                  }
                >
                  Registrar cobro
                </Button>
              </div>
              <RecoveryCancellation key={`${recovery.id}-${amount}`} recovery={recovery} disabled={recover.isPending}
                cancel={(input) => cancel.mutateAsync(input)} onSuccess={async () => {
                  await utils.invalidate();
                  toast.success("Cancelación sin cobro registrada. Revisá el presupuesto y la cobertura de tarjeta.");
                }} />
            </CardContent>
          </Card>
        );
      })}
      {!!cancelled.data?.length && <div><h3 className="font-semibold">Cancelados sin cobro</h3>{cancelled.data.map((row) => <p key={row.id} className="break-words">{row.movement.sharedWith} · {row.movement.description} · {formatCurrency(row.amount.toString(), row.currency)} · {row.settlementMovement?.description ?? "Cancelado sin cobro"}</p>)}</div>}
    </section>
  );
}
