"use client";

import { QueryState } from "@/features/shared/query-state";
import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DashboardData } from "@/features/dashboard/content";
import { envelopeIcon } from "@/features/dashboard/daily-summary";
import { bucketBudgetBalance, envelopeGroups } from "@/features/buckets/budget-balance";
import { BucketAssignment } from "@/features/buckets/bucket-assignment";
import { EnvelopeDisplayAmount } from "@/features/buckets/display-currency";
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
  const overview = api.overview.get.useQuery({ dashboard: true });
  // The shared procedure also serves legacy callers; this request opts into the dashboard DTO.
  const data: DashboardData | undefined = overview.data;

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
  const fxRef = overview.data?.fxRateUsdArs ?? null;

  return (
    <div className="buckets-workspace flex min-w-0 flex-col gap-4">
      <div className="buckets-heading-row">
        <div className="buckets-page-heading"><h1>Sobres</h1><p>Cuánto te queda para gastar en cada categoría.</p></div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button variant="outline" className="min-h-11 shrink-0"><Plus aria-hidden="true" className="size-4" /> Nuevo sobre</Button>} />
          <DialogContent>
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Nuevo sobre</DialogTitle>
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

      {overview.data && !overview.error && <BucketAssignment assignment={data?.assignment} fxRate={fxRef} />}

      {overview.data && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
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
        </div>
      )}

      <QueryState error={overview.error?.message} onRetry={() => { void overview.refetch(); }} />
      {overview.isLoading && (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      )}

      {!overview.isLoading && !overview.error && buckets.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Todavía no tenés sobres. Creá el primero.
        </p>
      )}

      {buckets.length > 0 && <section className="budget-list" aria-label="Mis sobres">
          <h2>Mis sobres</h2>
          {envelopeGroups(buckets, data?.assignment).map(({label, rows}) => <section key={label ?? "sobres"} aria-label={label ?? undefined}>
          {label && <h3 className="budget-group-label">{label}</h3>}
          {rows.map(b => {
            const balance = bucketBudgetBalance(b, data?.assignment);
            const Icon = envelopeIcon(b.name, Boolean(b.goalTarget));
            return (
            <Link key={b.id} href={`/buckets/${b.id}`} className="budget-row">
              <span className="budget-row-icon"><Icon size={18} aria-hidden="true" /></span>
              <span className="budget-row-name">
                <strong>{b.name}</strong>
                {b.monthlyTarget && <small>Meta mensual: {formatCurrency(b.monthlyTarget, b.currency)}</small>}
                {b.isPaymentBucket && <small>{b.currency}</small>}
              </span>
              <span className="budget-row-amount">
                <EnvelopeDisplayAmount amount={balance.amount} currency={balance.currency} estimated={balance.estimated} fxRate={fxRef}
                  primaryClassName={Number(balance.amount) < 0 ? "text-destructive" : ""} nativeOnly={b.isPaymentBucket} />
              </span>
            </Link>
          ); })}</section>)}
        </section>}
    </div>
  );
}
