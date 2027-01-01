"use client";

import { ContextHistoryLink } from "@/features/movements/context-history-link";
import { QueryState } from "@/features/shared/query-state";
import { bucketBudgetBalance } from "@/features/buckets/budget-balance";
import { EnvelopeCurrencyToggle, EnvelopeDisplayAmount } from "@/features/buckets/display-currency";
import { BudgetFundingForm, FondearForm } from "@/features/buckets/funding-form";
import { PaymentReserveDialog, PaymentReserveSummary, usePendingPaymentReserve } from "@/features/buckets/payment-reserve";
import { webFeatures } from "@/features/shared/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency, MOVEMENT_TYPE_LABELS } from "@/lib/format";
import { money } from "@/lib/money";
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

export function BucketDetail({ id }: { id: string }) {
  const router = useRouter();
  const utils = api.useUtils();
  const detail = api.bucket.detail.useQuery({ id });
  const overview = api.overview.get.useQuery();
  const pendingCurrency = detail.data?.currency === "USD" ? "ARS" : "USD";
  const hasPendingRelease = usePendingPaymentReserve(id, pendingCurrency);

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

  // Panel del bucket de pago — Convertir slice
  const [convertSliceOpen, setConvertSliceOpen] = useState(false);
  const [convertSliceCurrency, setConvertSliceCurrency] = useState("");
  const [convertSliceAmount, setConvertSliceAmount] = useState("");
  const [convertSliceRate, setConvertSliceRate] = useState("");
  const [convertSliceFromAccount, setConvertSliceFromAccount] = useState("");
  const [convertSliceToAccount, setConvertSliceToAccount] = useState("");

  // Panel del bucket de pago — Liberar slice extranjero
  const [releaseSliceOpen, setReleaseSliceOpen] = useState(false);
  const [releaseSliceCurrency, setReleaseSliceCurrency] = useState("");

  // Panel del bucket de pago — Sacar excedente
  const [withdrawExcessOpen, setWithdrawExcessOpen] = useState(false);
  const [withdrawExcessAmount, setWithdrawExcessAmount] = useState("");

  // Panel del bucket de pago — Cubrir faltante
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverAmount, setCoverAmount] = useState("");
  const [coverFromBucket, setCoverFromBucket] = useState("");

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
  const budgetFund = api.bucket.fundBudget.useMutation({
    onSuccess: async () => {
      await refresh();
      setAmount("");
      toast.success("Fondeado");
    },
    onError: (e) => toast.error(e.message),
  });
  const budgetRelease = api.bucket.releaseBudget.useMutation({
    onSuccess: async () => {
      await refresh();
      setRemoveOpen(false);
      setRemoveAmount("");
      toast.success("Devuelto a Para asignar");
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
  const convertPaymentSliceMut = api.bucket.convertPaymentSlice.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bucket.detail.invalidate({ id }),
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      setConvertSliceOpen(false);
      setConvertSliceAmount("");
      setConvertSliceRate("");
      toast.success("Conversión registrada");
    },
    onError: (e) => toast.error(e.message),
  });
  const paymentWithdrawExcessMut = api.bucket.paymentWithdrawExcess.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bucket.detail.invalidate({ id }),
        utils.overview.get.invalidate(),
      ]);
      setWithdrawExcessOpen(false);
      setWithdrawExcessAmount("");
      toast.success("Excedente sacado");
    },
    onError: (e) => toast.error(e.message),
  });
  const paymentCoverMut = api.bucket.paymentCover.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bucket.detail.invalidate({ id }),
        utils.overview.get.invalidate(),
      ]);
      setCoverOpen(false);
      setCoverAmount("");
      setCoverFromBucket("");
      toast.success("Faltante cubierto");
    },
    onError: (e) => toast.error(e.message),
  });

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando...</p>;
  }
  if (detail.error) return <QueryState error="No pudimos cargar este sobre." onRetry={() => { void detail.refetch(); }} />;
  if (!detail.data) {
    return (
      <p className="text-sm text-muted-foreground">
        Bucket no encontrado.{" "}
        <Link href="/buckets" className="underline">
          Volver
        </Link> <Link href={`/historial?bucketId=${id}`} className="text-sm text-primary underline">Ver movimientos</Link>
      </p>
    );
  }

  const d = detail.data;
  const budget = bucketBudgetBalance(d, d.budgetAssignment);
  const accounts = overview.data?.accounts ?? [];

  const isMultiCurrency = new Set(accounts.map((a) => a.currency)).size > 1;
  const otherCurrencies = [...new Set(accounts.map((a) => a.currency))].filter(
    (c) => c !== d.currency,
  );
  const accountsOfOtherCurrencies = accounts.filter(
    (a) => a.currency !== d.currency && a.type !== "credit_card",
  );
  const accountsOfBucketCurrency = accounts.filter(
    (a) => a.currency === d.currency && a.type !== "credit_card",
  );
  const withdrawMax = d.funding.find(
    (f) => f.sourceCurrency === removeSourceCurrency,
  )?.amount;

  function openConvertSlice(currency: string, amount: string) {
    setConvertSliceCurrency(currency);
    setConvertSliceAmount(amount);
    setConvertSliceRate(d.fxRateUsdArs ?? "");
    const fromAcc = accounts.find((a) => a.currency === currency && a.type !== "credit_card");
    const toAcc = accounts.find((a) => a.currency === d.currency && a.type !== "credit_card");
    setConvertSliceFromAccount(fromAcc?.id ?? "");
    setConvertSliceToAccount(toAcc?.id ?? "");
    setConvertSliceOpen(true);
  }

  function openReleaseSlice(currency: string) {
    setReleaseSliceCurrency(currency);
    setReleaseSliceOpen(true);
  }

  function openWithdrawExcess() {
    setWithdrawExcessAmount(money(d.firm).minus(money(d.debt ?? "0")).toString());
    setWithdrawExcessOpen(true);
  }

  function openCover() {
    setCoverAmount(money(d.debt ?? "0").minus(money(d.firm)).toString());
    setCoverFromBucket("");
    setCoverOpen(true);
  }

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(16rem,0.7fr)_minmax(0,1.3fr)] lg:items-start">
      <header className="min-w-0 space-y-3 rounded-3xl border bg-card p-5 sm:p-6">
        <Link href="/buckets" className="flex min-h-11 w-fit items-center text-sm text-muted-foreground underline">
          ← Buckets
        </Link>
        <div className="grid min-w-0 gap-2">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">{d.name}</h1>
            <p className="text-sm text-muted-foreground">
              {d.currency}
              {d.isPaymentBucket ? " · pago de tarjeta" : ""}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-3 border-t pt-3">
            <div className="min-w-0">
              <EnvelopeDisplayAmount className="break-words text-3xl font-semibold tabular-nums tracking-tight"
                amount={d.isPaymentBucket ? d.debt ?? "0" : budget.amount}
                currency={d.isPaymentBucket ? d.currency : budget.currency} estimated={budget.estimated} fxRate={d.fxRateUsdArs} nativeOnly={d.isPaymentBucket}
                primaryClassName={!d.isPaymentBucket && Number(budget.amount) < 0 ? "text-destructive" : ""} />
              {d.isPaymentBucket ? <p className="text-xs text-muted-foreground">Deuda pendiente en {d.currency}</p> : budget.projected ? <p className="text-xs text-muted-foreground">Presupuesto en ARS · disponible para gastar</p> : isMultiCurrency && <p className="text-xs text-muted-foreground">Saldo contable estimado</p>}
            </div>
            {!d.isPaymentBucket && <EnvelopeCurrencyToggle fxRate={d.fxRateUsdArs} />}
          </div>
        </div>
      </header>

      {!d.isPaymentBucket && (
        <Card className="min-w-0 lg:col-start-1">
          <CardContent className="py-4">
            {budget.projected ? <BudgetFundingForm amount={amount} setAmount={setAmount} isPending={budgetFund.isPending}
              onSubmit={(payload) => budgetFund.mutate({ bucketId: id, ...payload })} />
              : d.budgetAssignment && d.budgetAssignment.status !== "estimated" && d.budgetAssignment.status !== "no_confirmed_protection"
                ? <p role="status">Revisá las protecciones y cotización del presupuesto para fondear.</p>
              : <FondearForm
              bucketCurrency={d.currency}
              isMultiCurrency={isMultiCurrency}
              accounts={accounts}
              amount={amount}
              setAmount={setAmount}
              isPending={fund.isPending}
              onSubmit={(payload) => fund.mutate({ bucketId: id, ...payload })}
            />}
          </CardContent>
        </Card>
      )}

      {d.isPaymentBucket && (
        <>
          <Card className="min-w-0 lg:col-start-1">
            <CardContent className="flex min-w-0 flex-col gap-3 py-4">
              <p className="text-sm font-medium">Reserva de pago</p>
              <PaymentReserveSummary currency={d.currency} firm={d.firm} debt={d.debt} slices={d.slices} fxRateUsdArs={d.fxRateUsdArs} />
              {d.slices.filter((s) => money(s.amount).gt(0)).map((s) => (
                <div key={s.currency} className="flex min-w-0 flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-muted-foreground">Reserva en {s.currency}</span>
                  <div className="grid grid-cols-2 gap-2 sm:flex">
                    <Button className="min-h-11 w-full sm:w-auto" size="sm" variant="outline" onClick={() => openConvertSlice(s.currency, s.amount)}>
                      Registrar cambio
                    </Button>
                    {money(s.amount).gt(0) && (
                      <Button className="min-h-11 w-full sm:w-auto" size="sm" variant="outline" onClick={() => openReleaseSlice(s.currency)}>
                        Ajustar reserva
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              {hasPendingRelease && !d.slices.some(s => s.currency === pendingCurrency && money(s.amount).gt(0)) && <Button variant="outline" onClick={() => openReleaseSlice(pendingCurrency)}>Revisar ajuste pendiente</Button>}
              {money(d.firm).gt(money(d.debt ?? "0")) && (
                <Button className="min-h-11 w-full" size="sm" variant="outline" onClick={openWithdrawExcess}>
                  Sacar excedente ({formatCurrency(money(d.firm).minus(money(d.debt ?? "0")).toString(), d.currency)})
                </Button>
              )}
              {money(d.firm).lt(money(d.debt ?? "0")) && (
                <Button className="min-h-11 w-full" size="sm" variant="outline" onClick={openCover}>
                  Reservar {d.currency} para pagar ({formatCurrency(money(d.debt ?? "0").minus(money(d.firm)).toString(), d.currency)})
                </Button>
              )}
            </CardContent>
          </Card>

          <Dialog open={convertSliceOpen} onOpenChange={setConvertSliceOpen}>
            <DialogContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!convertSliceAmount.trim() || !convertSliceRate.trim() || !convertSliceFromAccount || !convertSliceToAccount) return;
                  convertPaymentSliceMut.mutate({
                    bucketId: id,
                    sliceCurrency: convertSliceCurrency as "ARS" | "USD",
                    amount: convertSliceAmount.trim(),
                    rate: convertSliceRate.trim(),
                    fromAccountId: convertSliceFromAccount,
                    toAccountId: convertSliceToAccount,
                  });
                }}
                className="flex flex-col gap-4"
              >
                <DialogHeader>
                  <DialogTitle>Registrar cambio de {convertSliceCurrency} a {d.currency}</DialogTitle>
                  <DialogDescription>
                    Registrá una conversión que hiciste entre tus cuentas y actualizá la reserva. Esta acción no paga la tarjeta.
                  </DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cps-amount">Monto ({convertSliceCurrency})</Label>
                  <Input
                    id="cps-amount"
                    inputMode="decimal"
                    value={convertSliceAmount}
                    onChange={(e) => setConvertSliceAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cps-rate">
                    Cotización (1 {convertSliceCurrency} = ? {d.currency})
                  </Label>
                  <Input
                    id="cps-rate"
                    inputMode="decimal"
                    value={convertSliceRate}
                    onChange={(e) => setConvertSliceRate(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cps-from">Cuenta de origen ({convertSliceCurrency})</Label>
                  <select
                    id="cps-from"
                    className={selectClass}
                    value={convertSliceFromAccount}
                    onChange={(e) => setConvertSliceFromAccount(e.target.value)}
                  >
                    {accounts
                      .filter((a) => a.currency === convertSliceCurrency && a.type !== "credit_card")
                      .map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                  </select>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cps-to">Cuenta de destino ({d.currency})</Label>
                  <select
                    id="cps-to"
                    className={selectClass}
                    value={convertSliceToAccount}
                    onChange={(e) => setConvertSliceToAccount(e.target.value)}
                  >
                    {accounts
                      .filter((a) => a.currency === d.currency && a.type !== "credit_card")
                      .map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                  </select>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={convertPaymentSliceMut.isPending}>
                    {convertPaymentSliceMut.isPending ? "Convirtiendo..." : "Convertir"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          {releaseSliceOpen && <PaymentReserveDialog key={`${id}:${releaseSliceCurrency}`} bucketId={id} sourceCurrency={releaseSliceCurrency as "ARS" | "USD"} client={webFeatures}
            onClose={() => setReleaseSliceOpen(false)} onSaved={() => { void Promise.all([utils.bucket.detail.invalidate({ id }), utils.overview.get.invalidate(), utils.movement.list.invalidate()]); }} />}

          <Dialog open={withdrawExcessOpen} onOpenChange={setWithdrawExcessOpen}>
            <DialogContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!withdrawExcessAmount.trim()) return;
                  paymentWithdrawExcessMut.mutate({
                    bucketId: id,
                    amount: withdrawExcessAmount.trim(),
                  });
                }}
                className="flex flex-col gap-4"
              >
                <DialogHeader>
                  <DialogTitle>Sacar excedente</DialogTitle>
                  <DialogDescription>
                    Devolvé el excedente del bucket de pago a Para asignar.
                  </DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="we-amount">Monto ({d.currency})</Label>
                  <Input
                    id="we-amount"
                    inputMode="decimal"
                    value={withdrawExcessAmount}
                    onChange={(e) => setWithdrawExcessAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={paymentWithdrawExcessMut.isPending}>
                    {paymentWithdrawExcessMut.isPending ? "Sacando..." : "Sacar"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={coverOpen} onOpenChange={setCoverOpen}>
            <DialogContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!coverAmount.trim()) return;
                  paymentCoverMut.mutate({
                    bucketId: id,
                    amount: coverAmount.trim(),
                    fromBucketId: coverFromBucket || undefined,
                  });
                }}
                className="flex flex-col gap-4"
              >
                <DialogHeader>
                  <DialogTitle>Reservar {d.currency} para pagar</DialogTitle>
                  <DialogDescription>
                    Asigná fondos en la moneda de la tarjeta desde Para asignar u otro sobre. No convierte reservas ni registra un pago.
                  </DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cov-amount">Monto ({d.currency})</Label>
                  <Input
                    id="cov-amount"
                    inputMode="decimal"
                    value={coverAmount}
                    onChange={(e) => setCoverAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="cov-src">Sobre de origen (vacío = Para asignar)</Label>
                  <select
                    id="cov-src"
                    className={selectClass}
                    value={coverFromBucket}
                    onChange={(e) => setCoverFromBucket(e.target.value)}
                  >
                    <option value="">Para asignar</option>
                    {(overview.data?.buckets ?? [])
                      .filter((b) => b.currency === d.currency && !b.isPaymentBucket)
                      .map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                  </select>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={paymentCoverMut.isPending}>
                    {paymentCoverMut.isPending ? "Cubriendo..." : "Cubrir"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </>
      )}

      {!d.isPaymentBucket && (
        <div className="grid grid-cols-2 gap-2 lg:col-start-1 sm:flex sm:flex-wrap">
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
            <DialogTrigger render={<Button className="min-h-11 w-full sm:w-auto" variant="outline" size="sm">Editar</Button>} />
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
            className="min-h-11 w-full sm:w-auto"
            disabled={archive.isPending}
            onClick={() => archive.mutate({ id })}
          >
            Archivar
          </Button>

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
              <DialogTrigger render={<Button className="min-h-11 w-full sm:w-auto" variant="outline" size="sm">Convertir</Button>} />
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

          {budget.projected && Number((budget.plan.releasableArs ?? budget.plan.spendableArs)) > 0 && (
            <Dialog open={removeOpen} onOpenChange={setRemoveOpen}>
              <DialogTrigger render={<Button variant="ghost" size="sm">Sacar a Para asignar</Button>} />
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Sacar a Para asignar</DialogTitle>
                  <DialogDescription>Devolvé el presupuesto disponible en ARS.</DialogDescription>
                </DialogHeader>
                <BudgetFundingForm operation="release" maxArs={(budget.plan.releasableArs ?? budget.plan.spendableArs)}
                  amount={removeAmount} setAmount={setRemoveAmount} isPending={budgetRelease.isPending}
                  onSubmit={(payload) => budgetRelease.mutate({ bucketId: id, ...payload })} />
              </DialogContent>
            </Dialog>
          )}
          {!budget.projected && d.funding.length > 0 && (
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

      <section className="min-w-0 flex flex-col gap-2 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <h2 className="text-sm font-medium text-muted-foreground">
          Histórico mensual
        </h2>
        {budget.projected && <p className="text-xs text-muted-foreground">Histórico contable en {d.currency}; las asignaciones fijas se reflejan en el presupuesto de arriba.</p>}
        {d.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>
        ) : (
          <div
            role="region"
            aria-label="Histórico mensual"
            tabIndex={0}
            className="max-w-full overflow-x-auto rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <table className="w-full min-w-[38rem] text-sm">
              <thead className="bg-secondary/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Mes</th>
                  <th className="px-3 py-2 text-right font-medium">Asignado</th>
                  <th className="px-3 py-2 text-right font-medium">Movido</th>
                  <th className="px-3 py-2 text-right font-medium">Gastado</th>
                  <th className="px-3 py-2 text-right font-medium">Disponible</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((row) => (
                  <tr key={row.month} className="border-t">
                    <td className="px-3 py-2">
                      {row.month.slice(0, 7)}
                      {row.openingAdjustment !== undefined && <span className="block text-xs text-muted-foreground">Apertura con cierre</span>}
                      {row.restartAdjustment !== undefined && <span className="block text-xs text-muted-foreground">Reinicio: {formatCurrency(row.restartAdjustment, d.currency)}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(row.allocated, d.currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(row.transferred, d.currency)}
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

      <section className="min-w-0 flex flex-col gap-2 lg:col-start-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Movimientos
        </h2>
        <ContextHistoryLink kind="bucket" id={d.id} />
        {d.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay movimientos todavía.
          </p>
        ) : (
          d.movements.map((m) => {
            const impact = m.firmDelta ?? m.reserveDelta;
            const impactCurrency =
              m.firmDelta !== null
                ? d.currency
                : (m.reserveCurrency ?? d.currency);
            const counterpart =
              m.counterpartAccountName ?? m.counterpartBucketName;
            const positive = impact !== null && Number(impact) >= 0;

            return (
              <div
                key={m.id}
                className="flex min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-3 sm:px-4"
              >
                <div className="min-w-0 flex flex-col gap-0.5">
                  <span className="text-sm">
                    {MOVEMENT_TYPE_LABELS[m.type] ?? m.type}
                  </span>
                  {m.type === "bucket_exchange" && m.reserveDelta !== null && m.firmDelta !== null && <span className="text-xs text-muted-foreground">Reserva: {formatCurrency(m.reserveDelta, m.reserveCurrency ?? d.currency)}</span>}
                  <span className="break-words text-xs text-muted-foreground">
                    {new Date(m.occurredAt).toLocaleDateString("es-AR")}
                    {m.description && ` · ${m.description}`}
                    {counterpart && ` · ${counterpart}`}
                  </span>
                </div>
                {impact !== null && (
                  <span
                    className={`text-sm tabular-nums font-medium ${
                      positive ? "text-positive" : "text-destructive"
                    }`}
                  >
                    {positive ? "+" : ""}
                    {formatCurrency(impact, impactCurrency)}
                  </span>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
