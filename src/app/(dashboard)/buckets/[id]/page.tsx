"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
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

export default function BucketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const utils = api.useUtils();
  const detail = api.bucket.detail.useQuery({ id });

  const [amount, setAmount] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [monthlyTarget, setMonthlyTarget] = useState("");

  const refresh = async () => {
    await Promise.all([
      utils.bucket.detail.invalidate({ id }),
      utils.overview.get.invalidate(),
    ]);
  };

  const fund = api.bucket.fund.useMutation({
    onSuccess: async () => {
      await refresh();
      setAmount("");
      toast.success("Fondeado");
    },
    onError: (e) => toast.error(e.message),
  });
  const update = api.bucket.update.useMutation({
    onSuccess: async () => {
      await refresh();
      setEditOpen(false);
      toast.success("Guardado");
    },
    onError: (e) => toast.error(e.message),
  });
  const archive = api.bucket.archive.useMutation({
    onSuccess: () => {
      toast.success("Bucket archivado");
      router.push("/buckets");
    },
    onError: (e) => toast.error(e.message),
  });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (detail.error || !detail.data) {
    return (
      <p className="text-sm text-muted-foreground">
        Bucket no encontrado.{" "}
        <Link href="/buckets" className="underline">
          Volver
        </Link>
      </p>
    );
  }

  const d = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/buckets" className="text-sm text-muted-foreground underline">
          ← Buckets
        </Link>
        <div className="mt-2 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">{d.name}</h1>
            <p className="text-sm text-muted-foreground">
              {d.currency}
              {d.isPaymentBucket ? " · pago de tarjeta" : ""}
            </p>
          </div>
          <p className="text-2xl font-semibold tabular-nums">
            {formatCurrency(d.available, d.currency)}
          </p>
        </div>
      </div>

      {!d.isPaymentBucket && (
        <Card>
          <CardContent className="py-4">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!amount.trim()) return;
                fund.mutate({ bucketId: id, amount: amount.trim() });
              }}
            >
              <div className="flex flex-1 flex-col gap-2">
                <Label htmlFor="amount">Fondear este mes</Label>
                <Input
                  id="amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                />
              </div>
              <Button type="submit" disabled={fund.isPending}>
                {fund.isPending ? "..." : "Fondear"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {!d.isPaymentBucket && (
        <div className="flex gap-2">
          <Dialog
            open={editOpen}
            onOpenChange={(o) => {
              setEditOpen(o);
              if (o) {
                setName(d.name);
                setMonthlyTarget(d.monthlyTarget ?? "");
              }
            }}
          >
            <DialogTrigger render={<Button variant="outline" size="sm">Editar</Button>} />
            <DialogContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  update.mutate({
                    id,
                    name: name.trim() || undefined,
                    monthlyTarget: monthlyTarget.trim() || undefined,
                  });
                }}
                className="flex flex-col gap-4"
              >
                <DialogHeader>
                  <DialogTitle>Editar bucket</DialogTitle>
                  <DialogDescription>Nombre y meta mensual.</DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="ename">Nombre</Label>
                  <Input id="ename" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="emt">Meta mensual</Label>
                  <Input
                    id="emt"
                    inputMode="decimal"
                    value={monthlyTarget}
                    onChange={(e) => setMonthlyTarget(e.target.value)}
                  />
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={update.isPending}>
                    Guardar
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
          <Button
            variant="ghost"
            size="sm"
            disabled={archive.isPending}
            onClick={() => archive.mutate({ id })}
          >
            Archivar
          </Button>
        </div>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Histórico mensual
        </h2>
        {d.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Mes</th>
                  <th className="px-3 py-2 text-right font-medium">Asignado</th>
                  <th className="px-3 py-2 text-right font-medium">Gastado</th>
                  <th className="px-3 py-2 text-right font-medium">Disponible</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((row) => (
                  <tr key={row.month} className="border-t">
                    <td className="px-3 py-2">{row.month.slice(0, 7)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(row.allocated, d.currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(row.spent, d.currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(row.available, d.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
