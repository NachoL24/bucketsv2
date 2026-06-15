"use client";

import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";

type MovementType =
  | "income"
  | "expense"
  | "transfer"
  | "exchange"
  | "credit_expense"
  | "credit_payment";

// Tipos que el usuario PUEDE cargar a mano (alimentan el dropdown). `adjustment`
// NO está acá: se crea solo desde flujos de cuenta (saldo inicial / ajustar saldo).
const SELECTABLE_TYPES: MovementType[] = [
  "income",
  "expense",
  "transfer",
  "exchange",
  "credit_expense",
  "credit_payment",
];

const SELECTABLE_TYPE_LABELS: Record<MovementType, string> = {
  income: "Ingreso",
  expense: "Gasto",
  transfer: "Transferencia",
  exchange: "Cambio de moneda",
  credit_expense: "Gasto con tarjeta",
  credit_payment: "Pago de tarjeta",
};

// Labels para MOSTRAR en el historial. Incluye los que no son cargables pero sí
// aparecen listados (adjustment).
const MOVEMENT_LABELS: Record<string, string> = {
  ...SELECTABLE_TYPE_LABELS,
  adjustment: "Ajuste de saldo",
};

const selectClass =
  "rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function MovimientosPage() {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();
  const recent = api.movement.list.useQuery();

  const [type, setType] = useState<MovementType>("expense");
  const [accountFromId, setAccountFromId] = useState("");
  const [accountToId, setAccountToId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [amount, setAmount] = useState("");
  const [amountTo, setAmountTo] = useState("");
  const [description, setDescription] = useState("");
  const [occurredDate, setOccurredDate] = useState(() =>
    new Date().toLocaleDateString("en-CA"),
  );

  const create = api.movement.create.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      setAmount("");
      setAmountTo("");
      setDescription("");
      toast.success("Movimiento cargado");
    },
    onError: (e) => toast.error(e.message),
  });

  const del = api.movement.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      toast.success("Movimiento borrado");
    },
    onError: (e) => toast.error(e.message),
  });

  const accounts = overview.data?.accounts ?? [];
  const buckets = overview.data?.buckets ?? [];
  const realAccounts = accounts.filter((a) => a.type !== "credit_card");
  const cardAccounts = accounts.filter((a) => a.type === "credit_card");
  const assignableBuckets = buckets.filter((b) => !b.isPaymentBucket);
  const categoryBuckets = assignableBuckets;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const desc = description.trim() || undefined;
    // Mediodía local para evitar corrimientos de día por timezone.
    const occurredAt = occurredDate
      ? new Date(`${occurredDate}T12:00:00`).toISOString()
      : undefined;
    try {
      switch (type) {
        case "income":
          create.mutate({ type, accountToId, amountTo: amount, occurredAt, description: desc });
          break;
        case "expense":
          create.mutate({ type, accountFromId, amountFrom: amount, bucketId: bucketId || undefined, occurredAt, description: desc });
          break;
        case "transfer":
          create.mutate({ type, accountFromId, accountToId, amount, occurredAt, description: desc });
          break;
        case "exchange":
          create.mutate({ type, accountFromId, accountToId, amountFrom: amount, amountTo, occurredAt, description: desc });
          break;
        case "credit_expense":
          create.mutate({ type, accountToId, bucketId, amountTo: amount, occurredAt, description: desc });
          break;
        case "credit_payment":
          create.mutate({ type, accountFromId, accountToId, amount, occurredAt, description: desc });
          break;
      }
    } catch {
      toast.error("Revisá los datos del movimiento.");
    }
  }

  const accountSelect = (
    value: string,
    onChange: (v: string) => void,
    list: typeof accounts,
    label: string,
  ) => (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <select
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
      >
        <option value="" disabled>
          Elegí una cuenta
        </option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} ({a.currency})
          </option>
        ))}
      </select>
    </div>
  );

  const bucketSelect = (
    value: string,
    onChange: (v: string) => void,
    list: typeof buckets,
    label: string,
    optional = false,
  ) => (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <select
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={!optional}
      >
        <option value="">{optional ? "Sin bucket" : "Elegí un bucket"}</option>
        {list.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} ({b.currency})
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Movimientos</h1>

      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Creá al menos una cuenta antes de cargar movimientos.
        </p>
      ) : (
        <Card>
          <CardContent className="py-5">
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="mtype">Tipo</Label>
                <select
                  id="mtype"
                  className={selectClass}
                  value={type}
                  onChange={(e) => setType(e.target.value as MovementType)}
                >
                  {SELECTABLE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SELECTABLE_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="fecha">Fecha</Label>
                <Input
                  id="fecha"
                  type="date"
                  value={occurredDate}
                  onChange={(e) => setOccurredDate(e.target.value)}
                />
              </div>

              {(type === "expense" || type === "transfer" || type === "exchange") &&
                accountSelect(accountFromId, setAccountFromId, realAccounts, "Cuenta origen")}
              {type === "credit_payment" &&
                accountSelect(accountFromId, setAccountFromId, realAccounts, "Pagás desde")}

              {(type === "income" || type === "transfer" || type === "exchange") &&
                accountSelect(accountToId, setAccountToId, realAccounts, "Cuenta destino")}
              {(type === "credit_expense" || type === "credit_payment") &&
                accountSelect(accountToId, setAccountToId, cardAccounts, "Tarjeta")}

              {type === "expense" &&
                bucketSelect(bucketId, setBucketId, assignableBuckets, "Bucket (opcional)", true)}
              {type === "credit_expense" &&
                bucketSelect(bucketId, setBucketId, categoryBuckets, "Categoría")}

              <div className="flex flex-col gap-2">
                <Label htmlFor="amount">
                  {type === "exchange" ? "Monto que sale" : "Monto"}
                </Label>
                <Input
                  id="amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  required
                />
              </div>

              {type === "exchange" && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="amountTo">Monto que entra</Label>
                  <Input
                    id="amountTo"
                    inputMode="decimal"
                    value={amountTo}
                    onChange={(e) => setAmountTo(e.target.value)}
                    placeholder="0"
                    required
                  />
                </div>
              )}

              <div className="flex flex-col gap-2">
                <Label htmlFor="desc">Descripción (opcional)</Label>
                <Input
                  id="desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Café, alquiler, sueldo..."
                />
              </div>

              <Button type="submit" disabled={create.isPending} className="self-start">
                {create.isPending ? "Cargando..." : "Cargar movimiento"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Últimos movimientos</h2>
        {(recent.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>
        )}
        {(recent.data ?? []).map((m) => {
          const amt = m.amountTo ?? m.amountFrom;
          const cur = m.currencyTo ?? m.currencyFrom;
          return (
            <Card key={m.id}>
              <CardContent className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium">
                    {MOVEMENT_LABELS[m.type] ?? m.type}
                    {m.description ? ` · ${m.description}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {amt && cur && (
                    <p className="text-sm tabular-nums">{formatCurrency(amt, cur)}</p>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={del.isPending}
                    onClick={() => del.mutate({ id: m.id })}
                  >
                    Borrar
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
