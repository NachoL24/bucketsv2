"use client";

import { QueryState } from "@/features/shared/query-state";
import Link from "next/link";

import { formatCurrency } from "@/lib/format";
import { api } from "@/trpc/react";
import { ContactBudgetOffsetPanel } from "@/components/contact-budget-offset-panel";
import { Card, CardContent } from "@/components/ui/card";

export function ContactDetail({ id }: { id: string }) {
  const contact = api.contact.detail.useQuery({ contactId: id });

  if (contact.isLoading) return <main className="px-4 py-5 md:px-8 md:py-8"><p className="text-sm text-muted-foreground">Cargando contacto…</p></main>;
  if (contact.error) return <QueryState error="No pudimos cargar el contacto." onRetry={() => { void contact.refetch(); }} />;
  if (!contact.data) return <main className="space-y-3 px-4 py-5 md:px-8 md:py-8"><Link href="/contactos" className="text-sm text-primary hover:underline">← Contactos</Link><p className="text-sm text-destructive">No encontramos este contacto.</p></main>;

  return <section className="space-y-5">
    <header className="space-y-1"><Link href="/contactos" className="text-sm text-primary hover:underline">← Contactos</Link><p className="text-sm text-muted-foreground">Cuenta corriente compartida</p><Link href={`/cuenta-corriente?contactId=${id}`} className="text-primary underline">Liquidar cuenta corriente</Link><h1 className="text-2xl font-semibold tracking-tight">{contact.data.name}</h1></header>
    <ContactBudgetOffsetPanel id={id} entries={contact.data.entries} />
    <section className="space-y-3"><h2 className="font-semibold">Historial</h2>{contact.data.entries.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay movimientos en la cuenta corriente.</p> : contact.data.entries.map((entry) => {
      const contactOwes = !entry.amount.startsWith("-");
      const settled = entry.balanceAfter === "0";
      const balanceLabel = settled ? "Saldado" : entry.balanceAfter.startsWith("-") ? "Le debés" : "Te debe";
      return <Card key={entry.id}><CardContent className="space-y-1 pt-4"><div className="flex items-start justify-between gap-4"><div><p className="font-medium">{entry.description || "Asiento de cuenta corriente"}</p><p className="text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleDateString("es-AR")} · {contactOwes ? "Te debe" : "Le debés"}</p></div><strong className={contactOwes ? "text-positive" : "text-warning"}>{contactOwes ? "+" : "−"}{formatCurrency(entry.amount.replace("-", ""), entry.currency)}</strong></div><p className="text-sm text-muted-foreground">Saldo luego del evento: <span className="font-medium text-foreground">{balanceLabel}{settled ? "" : ` ${formatCurrency(entry.balanceAfter.replace("-", ""), entry.currency)} · ${entry.currency}`}</span></p></CardContent></Card>;
    })}</section>
  </section>;
}
