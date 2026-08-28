"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency, ACCOUNT_TYPE_LABELS } from "@/lib/format";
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

type AccountType = "bank" | "wallet" | "cash" | "credit_card";
type Currency = "ARS" | "USD";

const selectClass =
  "rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function CuentasPage() {
  const utils = api.useUtils();
  const overview = api.overview.get.useQuery();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("bank");
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [initialBalance, setInitialBalance] = useState("");
  const [adjustFor, setAdjustFor] = useState<{ id: string; name: string } | null>(null);
  const [target, setTarget] = useState("");

  function resetForm() {
    setName("");
    setType("bank");
    setCurrency("ARS");
    setInitialBalance("");
  }

  const onDone = async () => {
    // El saldo inicial crea un movimiento adjustment → refrescar también el historial.
    await Promise.all([
      utils.overview.get.invalidate(),
      utils.movement.list.invalidate(),
    ]);
    setOpen(false);
    resetForm();
    toast.success("Cuenta creada");
  };
  const onError = (e: { message: string }) => toast.error(e.message);

  const createAccount = api.account.create.useMutation({ onSuccess: onDone, onError });
  const createCard = api.account.createCreditCard.useMutation({ onSuccess: onDone, onError });
  const setBalance = api.account.setBalance.useMutation({
    onSuccess: async () => {
      // El ajuste es un movimiento adjustment → refrescar también el historial.
      await Promise.all([
        utils.overview.get.invalidate(),
        utils.movement.list.invalidate(),
      ]);
      setAdjustFor(null);
      setTarget("");
      toast.success("Saldo ajustado");
    },
    onError,
  });

  const archive = api.account.archive.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      toast.success("Cuenta archivada");
    },
    onError,
  });
  const rename = api.account.update.useMutation({
    onSuccess: async () => {
      await utils.overview.get.invalidate();
      setEditId(null);
      toast.success("Cuenta actualizada");
    },
    onError,
  });

  const submitting = createAccount.isPending || createCard.isPending;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    if (type === "credit_card") {
      createCard.mutate({ name: name.trim(), currency });
    } else {
      createAccount.mutate({
        name: name.trim(),
        type,
        currency,
        initialBalance: initialBalance.trim() || undefined,
      });
    }
  }

  const accounts = overview.data?.accounts ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Cuentas</h1>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button>Nueva cuenta</Button>} />
          <DialogContent>
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Nueva cuenta</DialogTitle>
                <DialogDescription>
                  Un lugar donde vive tu plata. La moneda no se cambia después.
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-2">
                <Label htmlFor="name">Nombre</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Galicia, MP, Efectivo, Visa..."
                  autoFocus
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="type">Tipo</Label>
                <select
                  id="type"
                  className={selectClass}
                  value={type}
                  onChange={(e) => setType(e.target.value as AccountType)}
                >
                  {(["bank", "wallet", "cash", "credit_card"] as const).map((t) => (
                    <option key={t} value={t}>
                      {ACCOUNT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="currency">Moneda</Label>
                <select
                  id="currency"
                  className={selectClass}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as Currency)}
                >
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                </select>
              </div>

              {type !== "credit_card" && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="initialBalance">Saldo inicial (opcional)</Label>
                  <Input
                    id="initialBalance"
                    inputMode="decimal"
                    value={initialBalance}
                    onChange={(e) => setInitialBalance(e.target.value)}
                    placeholder="0"
                  />
                  <p className="text-xs text-muted-foreground">
                    La plata que ya tenés en esta cuenta. Queda lista para asignar.
                  </p>
                </div>
              )}

              {type === "credit_card" && (
                <p className="text-sm text-muted-foreground">
                  Se va a crear automáticamente su bucket de pago.
                </p>
              )}

              <DialogFooter>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Creando..." : "Crear"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {overview.isLoading && (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      )}

      {!overview.isLoading && accounts.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Todavía no tenés cuentas. Creá la primera.
        </p>
      )}

      <div className="flex flex-col gap-2">
        {accounts.map((a) => {
          const isCard = a.type === "credit_card";
          return (
            <Card key={a.id} className="glass-panel rounded-2xl">
              <CardContent className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 p-4 pb-3 sm:flex sm:items-center sm:justify-between">
                <Link href={`/accounts/${a.id}`} className="min-w-0 hover:underline">
                  <p className="text-lg font-semibold leading-tight tracking-tight">{a.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {ACCOUNT_TYPE_LABELS[a.type]} · {a.currency}
                  </p>
                </Link>
                <div className="contents sm:flex sm:min-w-0 sm:items-center sm:gap-4">
                  <div className="text-right">
                    <p className="text-xl font-bold leading-tight tracking-tight tabular-nums">
                      {formatCurrency(a.balance, a.currency)}
                    </p>
                    {isCard && (
                      <p className="text-xs text-muted-foreground">deuda</p>
                    )}
                  </div>
                  <div className="col-span-2 flex flex-wrap justify-end gap-2 pt-1 sm:col-span-1 sm:pt-0">
                  {!isCard && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-auto"
                      onClick={() => {
                        setAdjustFor({ id: a.id, name: a.name });
                        setTarget("");
                      }}
                    >
                      Ajustar saldo
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-auto"
                    onClick={() => {
                      setEditId(a.id);
                      setEditName(a.name);
                    }}
                  >
                    Editar
                  </Button>
                  <Button variant="ghost" size="sm" className="w-auto text-muted-foreground" disabled={archive.isPending} onClick={() => archive.mutate({ id: a.id })}>
                    <span className="sm:hidden">Más</span><span className="hidden sm:inline">Archivar</span>
                  </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog
        open={editId !== null}
        onOpenChange={(o) => {
          if (!o) setEditId(null);
        }}
      >
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (editId && editName.trim()) {
                rename.mutate({ id: editId, name: editName.trim() });
              }
            }}
            className="flex flex-col gap-4"
          >
            <DialogHeader>
              <DialogTitle>Renombrar cuenta</DialogTitle>
              <DialogDescription>
                Solo el nombre; la moneda y el tipo no se cambian.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="rename">Nombre</Label>
              <Input
                id="rename"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={rename.isPending}>
                Guardar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={adjustFor !== null}
        onOpenChange={(o) => {
          if (!o) {
            setAdjustFor(null);
            setTarget("");
          }
        }}
      >
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (adjustFor) setBalance.mutate({ id: adjustFor.id, targetBalance: target });
            }}
            className="flex flex-col gap-4"
          >
            <DialogHeader>
              <DialogTitle>Ajustar saldo</DialogTitle>
              <DialogDescription>
                ¿Cuánta plata tenés realmente en {adjustFor?.name}? La app calcula el
                ajuste sola.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="target">Saldo real</Label>
              <Input
                id="target"
                inputMode="decimal"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="0"
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={setBalance.isPending}>
                {setBalance.isPending ? "Ajustando..." : "Ajustar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
