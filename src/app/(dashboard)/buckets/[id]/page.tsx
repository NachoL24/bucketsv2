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

const selectClass =
  "rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function BucketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const utils = api.useUtils();
  const detail = api.bucket.detail.useQuery({ id });
  const overview = api.overview.get.useQuery();

  const [amount, setAmount] = useState("");

  // Editar
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [monthlyTarget, setMonthlyTarget] = useState("");

  // Convertir
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertSourceCurrency, setConvertSourceCurrency] = useState("");
  const [convertAmount, setConvertAmount] = useState("");
  const [convertRate, setConvertRate] = useState("");
  const [convertFromAccount, setConvertFromAccount] = useState("");
  const [convertToAccount, setConvertToAccount] = useState("");

  // Sacar a Para asignar
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeSourceCurrency, setRemoveSourceCurrency] = useState("");
  const [removeAmount, setRemoveAmount] = useState("");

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
  const convert = api.bucket.convert.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bucket.detail.invalidate({ id }),
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      setConvertOpen(false);
      setConvertAmount("");
      setConvertRate("");
      setConvertFromAccount("");
      setConvertToAccount("");
      toast.success("Conversión registrada");
    },
    onError: (e) => toast.error(e.message),
  });
  const withdraw = api.bucket.withdraw.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bucket.detail.invalidate({ id }),
        utils.overview.get.invalidate(),
      ]);
      setRemoveOpen(false);
      setRemoveAmount("");
      toast.success("Devuelto a Para asignar");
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
  const accounts = overview.data?.accounts ?? [];

  // Multi-currency: el usuario tiene cuentas en más de una moneda
  const isMultiCurrency = new Set(accounts.map((a) => a.currency)).size > 1;

  // Monedas distintas a la del bucket que el usuario posee
  const otherCurrencies = [...new Set(accounts.map((a) => a.currency))].filter(
    (c) => c !== d.currency,
  );

  // Cuentas de origen (moneda distinta al bucket) y destino (misma moneda)
  const accountsOfOtherCurrencies = accounts.filter(
    (a) => a.currency !== d.currency && a.type !== "credit_card",
  );
  const accountsOfBucketCurrency = accounts.filter(
    (a) => a.currency === d.currency && a.type !== "credit_card",
  );

  // Máximo a sacar de la moneda elegida = lo fondeado este mes en esa moneda.
  const withdrawMax = d.funding.find(
    (f) => f.sourceCurrency === removeSourceCurrency,
  )?.amount;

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
          <div className="text-right">
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(d.available, d.currency)}
            </p>
            {isMultiCurrency && (
              <p className="text-xs text-muted-foreground">estimado</p>
            )}
          </div>
        </div>
      </div>

      {!d.isPaymentBucket && (
        <Card>
          <CardContent className="py-4">
            <FondearForm
              bucketCurrency={d.currency}
              isMultiCurrency={isMultiCurrency}
              accounts={accounts}
              amount={amount}
              setAmount={setAmount}
              isPending={fund.isPending}
              onSubmit={(payload) => fund.mutate({ bucketId: id, ...payload })}
            />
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

          {/* Convertir reserva — solo multi-moneda */}
          {isMultiCurrency && (
            <Dialog
              open={convertOpen}
              onOpenChange={(o) => {
                setConvertOpen(o);
                if (o && otherCurrencies[0]) {
                  setConvertSourceCurrency(otherCurrencies[0]);
                  setConvertFromAccount(accountsOfOtherCurrencies[0]?.id ?? "");
                  setConvertToAccount(accountsOfBucketCurrency[0]?.id ?? "");
                }
              }}
            >
              <DialogTrigger render={<Button variant="outline" size="sm">Convertir</Button>} />
              <DialogContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!convertAmount.trim() || !convertRate.trim() || !convertFromAccount || !convertToAccount) return;
                    convert.mutate({
                      bucketId: id,
                      sourceCurrency: convertSourceCurrency as "ARS" | "USD",
                      amount: convertAmount.trim(),
                      rate: convertRate.trim(),
                      fromAccountId: convertFromAccount,
                      toAccountId: convertToAccount,
                    });
                  }}
                  className="flex flex-col gap-4"
                >
                  <DialogHeader>
                    <DialogTitle>Convertir reserva</DialogTitle>
                    <DialogDescription>
                      Registrá el cambio real y convertí la reserva a {d.currency} firme.
                    </DialogDescription>
                  </DialogHeader>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="conv-src-cur">Moneda de origen</Label>
                    <select
                      id="conv-src-cur"
                      className={selectClass}
                      value={convertSourceCurrency}
                      onChange={(e) => {
                        setConvertSourceCurrency(e.target.value);
                        const acc = accounts.find(
                          (a) => a.currency === e.target.value && a.type !== "credit_card",
                        );
                        setConvertFromAccount(acc?.id ?? "");
                      }}
                    >
                      {otherCurrencies.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="conv-amount">
                      Monto ({convertSourceCurrency || otherCurrencies[0]})
                    </Label>
                    <Input
                      id="conv-amount"
                      inputMode="decimal"
                      value={convertAmount}
                      onChange={(e) => setConvertAmount(e.target.value)}
                      placeholder="0"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="conv-rate">
                      Cotización real (1 {convertSourceCurrency || otherCurrencies[0]} = ? {d.currency})
                    </Label>
                    <Input
                      id="conv-rate"
                      inputMode="decimal"
                      value={convertRate}
                      onChange={(e) => setConvertRate(e.target.value)}
                      placeholder="0"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="conv-from">Cuenta de origen ({convertSourceCurrency || otherCurrencies[0]})</Label>
                    <select
                      id="conv-from"
                      className={selectClass}
                      value={convertFromAccount}
                      onChange={(e) => setConvertFromAccount(e.target.value)}
                    >
                      {accountsOfOtherCurrencies
                        .filter((a) => a.currency === (convertSourceCurrency || otherCurrencies[0]))
                        .map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="conv-to">Cuenta de destino ({d.currency})</Label>
                    <select
                      id="conv-to"
                      className={selectClass}
                      value={convertToAccount}
                      onChange={(e) => setConvertToAccount(e.target.value)}
                    >
                      {accountsOfBucketCurrency.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>

                  <DialogFooter>
                    <Button type="submit" disabled={convert.isPending}>
                      {convert.isPending ? "Convirtiendo..." : "Convertir"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}

          {/* Sacar a Para asignar — si el sobre tiene algo fondeado este mes */}
          {d.funding.length > 0 && (
            <Dialog
              open={removeOpen}
              onOpenChange={(o) => {
                setRemoveOpen(o);
                if (o && d.funding[0]) {
                  setRemoveSourceCurrency(d.funding[0].sourceCurrency);
                }
              }}
            >
              <DialogTrigger render={<Button variant="ghost" size="sm">Sacar a Para asignar</Button>} />
              <DialogContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!removeAmount.trim() || !removeSourceCurrency) return;
                    withdraw.mutate({
                      bucketId: id,
                      sourceCurrency: removeSourceCurrency as "ARS" | "USD",
                      amount: removeAmount.trim(),
                    });
                  }}
                  className="flex flex-col gap-4"
                >
                  <DialogHeader>
                    <DialogTitle>Sacar a Para asignar</DialogTitle>
                    <DialogDescription>
                      Devolvé fondeo de este sobre al pool de Para asignar de su moneda.
                    </DialogDescription>
                  </DialogHeader>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="rem-src-cur">Moneda</Label>
                    <select
                      id="rem-src-cur"
                      className={selectClass}
                      value={removeSourceCurrency}
                      onChange={(e) => setRemoveSourceCurrency(e.target.value)}
                    >
                      {d.funding.map((f) => (
                        <option key={f.sourceCurrency} value={f.sourceCurrency}>
                          {f.sourceCurrency} — máx {formatCurrency(f.amount, f.sourceCurrency)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="rem-amount">Monto ({removeSourceCurrency})</Label>
                    <Input
                      id="rem-amount"
                      inputMode="decimal"
                      value={removeAmount}
                      onChange={(e) => setRemoveAmount(e.target.value)}
                      placeholder="0"
                    />
                    {withdrawMax && (
                      <p className="text-xs text-muted-foreground">
                        Máximo a sacar: {formatCurrency(withdrawMax, removeSourceCurrency)}
                      </p>
                    )}
                  </div>

                  <DialogFooter>
                    <Button type="submit" disabled={withdraw.isPending}>
                      {withdraw.isPending ? "Sacando..." : "Sacar"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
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

// ─────────────────────────────────────────────
// Sub-componente del formulario de fondeo
// ─────────────────────────────────────────────
type Account = {
  id: string;
  name: string;
  currency: string;
  type: string;
};

type FondearPayload =
  | { amount: string }
  | { amount: string; sourceCurrency: "ARS" | "USD"; indicativeRate: string };

function FondearForm({
  bucketCurrency,
  isMultiCurrency,
  accounts,
  amount,
  setAmount,
  isPending,
  onSubmit,
}: {
  bucketCurrency: string;
  isMultiCurrency: boolean;
  accounts: Account[];
  amount: string;
  setAmount: (v: string) => void;
  isPending: boolean;
  onSubmit: (payload: FondearPayload) => void;
}) {
  const currencies = [...new Set(accounts.map((a) => a.currency))];
  const [sourceCurrency, setSourceCurrency] = useState(bucketCurrency);
  const [indicativeRate, setIndicativeRate] = useState("");

  const isCross = isMultiCurrency && sourceCurrency !== bucketCurrency;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!amount.trim()) return;
    if (isCross) {
      if (!indicativeRate.trim()) return;
      onSubmit({
        amount: amount.trim(),
        sourceCurrency: sourceCurrency as "ARS" | "USD",
        indicativeRate: indicativeRate.trim(),
      });
    } else {
      onSubmit({ amount: amount.trim() });
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
      {isMultiCurrency && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="fund-src-cur">¿Con qué moneda fondeás?</Label>
          <select
            id="fund-src-cur"
            className={selectClass}
            value={sourceCurrency}
            onChange={(e) => {
              setSourceCurrency(e.target.value);
              setIndicativeRate("");
            }}
          >
            {currencies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      )}

      <div className={`flex ${isMultiCurrency ? "flex-col gap-2" : "items-end gap-2"}`}>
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

        {isCross && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="fund-rate">
              Cotización (1 {sourceCurrency} = ? {bucketCurrency})
            </Label>
            <Input
              id="fund-rate"
              inputMode="decimal"
              value={indicativeRate}
              onChange={(e) => setIndicativeRate(e.target.value)}
              placeholder="0"
            />
          </div>
        )}

        {isMultiCurrency ? (
          <Button type="submit" disabled={isPending} className="self-start">
            {isPending ? "..." : "Fondear"}
          </Button>
        ) : (
          <Button type="submit" disabled={isPending}>
            {isPending ? "..." : "Fondear"}
          </Button>
        )}
      </div>
    </form>
  );
}
