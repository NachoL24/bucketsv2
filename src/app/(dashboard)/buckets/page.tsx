"use client";

import { QueryState } from "@/features/shared/query-state";
import Link from "next/link";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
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

type Currency = "ARS" | "USD";

const selectClass =
  "rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function BucketsPage() {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [monthlyTarget, setMonthlyTarget] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalDeadline, setGoalDeadline] = useState("");
  const [editingFx, setEditingFx] = useState(false);
  const [fxDraft, setFxDraft] = useState("");

  function resetForm() {
    setName("");
    setCurrency("ARS");
    setMonthlyTarget("");
    setGoalTarget("");
    setGoalDeadline("");
  }

  const create = api.bucket.create.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      setOpen(false);
      resetForm();
      toast.success("Bucket creado");
    },
    onError: (e) => toast.error(e.message),
  });
  const setFx = api.user.setFxRate.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      setEditingFx(false);
      toast.success("Cotización actualizada");
    },
    onError: (e) => toast.error(e.message),
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    create.mutate({
      name: n,
      currency,
      monthlyTarget: monthlyTarget.trim() || undefined,
      goalTarget: goalTarget.trim() || undefined,
      goalDeadline: goalDeadline || undefined,
    });
  }

  const buckets = overview.data?.buckets ?? [];
  const toAssign = overview.data?.toAssign ?? [];
  const accounts = overview.data?.accounts ?? [];

  // Multi-currency: el usuario tiene cuentas en más de una moneda
  const isMultiCurrency = new Set(accounts.map((a) => a.currency)).size > 1;
  const fxRef = overview.data?.fxRateUsdArs ?? null;
  const currencies = new Set([...accounts.map((a) => a.currency), ...buckets.map((b) => b.currency)]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Buckets</h1>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button className="min-h-11 w-full sm:w-auto">Nuevo bucket</Button>} />
          <DialogContent>
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Nuevo bucket</DialogTitle>
                <DialogDescription>
                  Un sobre que fondeás con tu plata. Las metas son opcionales.
                </DialogDescription>
              </DialogHeader>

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

              <div className="flex flex-col gap-2">
                <Label htmlFor="mtarget">Meta mensual (opcional)</Label>
                <Input
                  id="mtarget"
                  inputMode="decimal"
                  value={monthlyTarget}
                  onChange={(e) => setMonthlyTarget(e.target.value)}
                  placeholder="Cuánto querés fondear por mes"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="gtarget">Objetivo total (opcional)</Label>
                <Input
                  id="gtarget"
                  inputMode="decimal"
                  value={goalTarget}
                  onChange={(e) => setGoalTarget(e.target.value)}
                  placeholder="Ej: meta de ahorro"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="gdeadline">Fecha límite del objetivo (opcional)</Label>
                <Input
                  id="gdeadline"
                  type="date"
                  value={goalDeadline}
                  onChange={(e) => setGoalDeadline(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? "Creando..." : "Crear"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Para asignar: tablero de presupuesto por moneda */}
      <div className="grid gap-2 sm:grid-cols-2">
        {toAssign.map((t) => {
          const negative = Number(t.amount) < 0;
          return (
            <Card key={t.currency}>
              <CardContent className="flex items-center justify-between py-3">
                <span className="text-sm text-muted-foreground">
                  Para asignar · {t.currency}
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    negative ? "text-destructive" : "text-positive"
                  }`}
                >
                  {formatCurrency(t.amount, t.currency)}
                </span>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {currencies.size > 1 && (
        <div className="flex items-center gap-2 text-sm">
          {editingFx ? (
            <>
              <Input
                className="w-28"
                inputMode="decimal"
                value={fxDraft}
                onChange={(e) => setFxDraft(e.target.value)}
                aria-label="Dólar de referencia"
              />
              <Button size="sm" onClick={() => { if (fxDraft.trim()) setFx.mutate({ rate: fxDraft }); }} disabled={setFx.isPending}>
                Guardar
              </Button>
            </>
          ) : (
            <button
              className="inline-flex items-center gap-2 text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => { setFxDraft(fxRef ?? ""); setEditingFx(true); }}
            >
              Dólar ref: {fxRef ? `$${fxRef}` : "sin configurar"} <Pencil aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
      )}

      <QueryState error={overview.error?.message} onRetry={() => { void overview.refetch(); }} />
      {overview.isLoading && (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      )}

      {!overview.isLoading && !overview.error && buckets.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Todavía no tenés buckets. Creá el primero.
        </p>
      )}

      <div className="bucket-overview-list">
        {buckets.map((b) => (
          <Link key={b.id} href={`/buckets/${b.id}`} className="min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full min-w-0 transition-colors hover:bg-secondary/40">
              <CardContent className="bucket-overview-content">
                <div className="min-w-0">
                  <p className="break-words font-medium">
                    {b.name}
                    {b.isPaymentBucket && (
                      <span className="ml-1 inline-block rounded bg-secondary px-1.5 py-0.5 align-middle text-xs text-muted-foreground sm:ml-2">
                        pago de tarjeta
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {b.currency}
                    {b.monthlyTarget
                      ? ` · meta mensual ${formatCurrency(b.monthlyTarget, b.currency)}`
                      : ""}
                  </p>
                </div>
                <div className="min-w-0 text-right">
                  <p className="break-all font-medium tabular-nums">
                    {formatCurrency(b.available, b.currency)}
                  </p>
                  {isMultiCurrency && (
                    <p className="text-xs text-muted-foreground">estimado</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
