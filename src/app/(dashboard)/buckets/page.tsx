"use client";

import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency, BUCKET_TYPE_LABELS } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type BucketType = "monthly" | "goal" | "reserve";
type Currency = "ARS" | "USD";

const selectClass =
  "rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function BucketsPage() {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();

  const [open, setOpen] = useState(false);
  const [type, setType] = useState<BucketType>("monthly");
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [monthlyBudget, setMonthlyBudget] = useState("");
  const [rollover, setRollover] = useState<"rollover" | "reset">("rollover");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalDeadline, setGoalDeadline] = useState("");

  function resetForm() {
    setType("monthly");
    setName("");
    setCurrency("ARS");
    setMonthlyBudget("");
    setRollover("rollover");
    setGoalTarget("");
    setGoalDeadline("");
  }

  const onError = (e: { message: string }) => toast.error(e.message);
  const create = api.bucket.create.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      setOpen(false);
      resetForm();
      toast.success("Bucket creado");
    },
    onError,
  });
  const archive = api.bucket.archive.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      toast.success("Bucket archivado");
    },
    onError,
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (type === "monthly") {
      create.mutate({ type, name: n, currency, monthlyBudget, rollover });
    } else if (type === "goal") {
      create.mutate({
        type,
        name: n,
        currency,
        goalTarget: goalTarget.trim() || undefined,
        goalDeadline: goalDeadline || undefined,
      });
    } else {
      create.mutate({ type, name: n, currency });
    }
  }

  const buckets = overview.data?.buckets ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Buckets</h1>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button>Nuevo bucket</Button>} />
          <DialogContent>
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Nuevo bucket</DialogTitle>
                <DialogDescription>
                  Plata reservada para un propósito.
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-2">
                <Label htmlFor="btype">Tipo</Label>
                <select
                  id="btype"
                  className={selectClass}
                  value={type}
                  onChange={(e) => setType(e.target.value as BucketType)}
                >
                  {(["monthly", "goal", "reserve"] as const).map((t) => (
                    <option key={t} value={t}>
                      {BUCKET_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="bname">Nombre</Label>
                <Input
                  id="bname"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Supermercado, Vacaciones, Alquiler..."
                  autoFocus
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="bcurrency">Moneda</Label>
                <select
                  id="bcurrency"
                  className={selectClass}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as Currency)}
                >
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                </select>
              </div>

              {type === "monthly" && (
                <>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="budget">Presupuesto mensual</Label>
                    <Input
                      id="budget"
                      inputMode="decimal"
                      value={monthlyBudget}
                      onChange={(e) => setMonthlyBudget(e.target.value)}
                      placeholder="150000"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="rollover">Al fin de mes</Label>
                    <select
                      id="rollover"
                      className={selectClass}
                      value={rollover}
                      onChange={(e) =>
                        setRollover(e.target.value as "rollover" | "reset")
                      }
                    >
                      <option value="rollover">Rolar el remanente</option>
                      <option value="reset">Reiniciar</option>
                    </select>
                  </div>
                </>
              )}

              {type === "goal" && (
                <>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="target">Objetivo (opcional)</Label>
                    <Input
                      id="target"
                      inputMode="decimal"
                      value={goalTarget}
                      onChange={(e) => setGoalTarget(e.target.value)}
                      placeholder="Sin objetivo = fondo abierto"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="deadline">Fecha límite (opcional)</Label>
                    <Input
                      id="deadline"
                      type="date"
                      value={goalDeadline}
                      onChange={(e) => setGoalDeadline(e.target.value)}
                    />
                  </div>
                </>
              )}

              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? "Creando..." : "Crear"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {overview.isLoading && (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      )}

      {!overview.isLoading && buckets.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Todavía no tenés buckets. Creá el primero.
        </p>
      )}

      <div className="flex flex-col gap-2">
        {buckets.map((b) => (
          <Card key={b.id}>
            <CardContent className="flex items-center justify-between py-4">
              <div>
                <p className="font-medium">
                  {b.name}
                  {b.isPaymentBucket && (
                    <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                      pago de tarjeta
                    </span>
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {BUCKET_TYPE_LABELS[b.type]} · {b.currency}
                  {b.type === "monthly" && b.monthlyBudget
                    ? ` · presupuesto ${formatCurrency(b.monthlyBudget, b.currency)}`
                    : ""}
                  {b.type === "goal" && b.goalTarget
                    ? ` · objetivo ${formatCurrency(b.goalTarget, b.currency)}`
                    : ""}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <p className="font-medium tabular-nums">
                  {formatCurrency(b.balance, b.currency)}
                </p>
                {!b.isPaymentBucket && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ id: b.id })}
                  >
                    Archivar
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
