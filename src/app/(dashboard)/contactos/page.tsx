"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/trpc/react";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export default function ContactosPage() {
  const utils = api.useUtils();
  const contacts = api.contact.list.useQuery();
  const [name, setName] = useState("");
  const [contactId, setContactId] = useState("");
  const [currency, setCurrency] = useState<"ARS" | "USD">("ARS");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");

  const create = api.contact.create.useMutation({
    onSuccess: async (contact) => {
      await utils.contact.list.invalidate();
      setName("");
      setContactId(contact.id);
      toast.success("Contacto creado");
    },
    onError: (error) => toast.error(error.message),
  });
  const append = api.contact.appendEntry.useMutation({
    onSuccess: async () => {
      await utils.contact.list.invalidate();
      setAmount("");
      setDescription("");
      toast.success("Asiento registrado");
    },
    onError: (error) => toast.error(error.message),
  });

  return <main className="space-y-5 px-4 py-5 pb-24 md:px-8 md:py-8 md:pb-8">
    <header><p className="text-sm text-muted-foreground">Deudas compartidas</p><h1 className="text-2xl font-semibold tracking-tight">Contactos</h1></header>
    <Card><CardContent className="space-y-3 pt-5"><h2 className="font-medium">Nuevo contacto</h2><form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); create.mutate({ name }); }}><Input aria-label="Nombre del contacto" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Cami" /><Button type="submit" disabled={create.isPending || !name.trim()}>Crear</Button></form></CardContent></Card>
    <Card><CardContent className="space-y-3 pt-5"><h2 className="font-medium">Registrar deuda</h2><p className="text-sm text-muted-foreground">Usá un monto positivo si te debe el contacto; negativo si vos le debés. No mueve tus cuentas reales.</p><form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); append.mutate({ contactId, currency, amount, description: description || undefined }); }}><label className="space-y-1"><span className="text-sm">Contacto</span><select aria-label="Contacto" className="h-10 w-full rounded-md border bg-background px-3" value={contactId} onChange={(event) => setContactId(event.target.value)}><option value="">Elegí un contacto</option>{(contacts.data ?? []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</select></label><label className="space-y-1"><span className="text-sm">Moneda</span><select aria-label="Moneda" className="h-10 w-full rounded-md border bg-background px-3" value={currency} onChange={(event) => setCurrency(event.target.value as "ARS" | "USD")}><option value="ARS">ARS</option><option value="USD">USD</option></select></label><label className="space-y-1"><span className="text-sm">Monto con signo</span><Input aria-label="Monto con signo" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Ej. 10000 o -10000" /></label><label className="space-y-1"><span className="text-sm">Detalle</span><Input aria-label="Detalle" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Opcional" /></label><Button type="submit" disabled={append.isPending || !contactId || !amount}>Registrar</Button></form></CardContent></Card>
    <section className="space-y-3"><h2 className="font-semibold">Cuenta corriente</h2>{contacts.isLoading ? <p className="text-sm text-muted-foreground">Cargando contactos…</p> : (contacts.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Todavía no cargaste contactos.</p> : (contacts.data ?? []).map((contact) => <Card key={contact.id}><CardContent className="space-y-2 pt-5"><div className="flex items-center justify-between gap-3"><h3 className="font-medium">{contact.name}</h3><Link href={`/contactos/${contact.id}`} className="text-sm text-primary hover:underline">Ver ficha</Link></div>{contact.balances.length === 0 ? <p className="text-sm text-muted-foreground">Sin saldo pendiente.</p> : contact.balances.map((balance) => <div key={balance.currency} className="flex items-center justify-between text-sm"><span>{balance.direction === "contact_owes_user" ? "Te debe" : "Le debés"} · {balance.currency}</span><strong>{formatCurrency(balance.amount.replace("-", ""), balance.currency)}</strong></div>)}</CardContent></Card>)}</section>
  </main>;
}
