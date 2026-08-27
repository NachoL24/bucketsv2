"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { BarChart3, CreditCard, FolderKanban, House, LogOut, Repeat2, WalletCards } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const links = [
  { href: "/", label: "Resumen", icon: House },
  { href: "/cuentas", label: "Cuentas", icon: WalletCards },
  { href: "/buckets", label: "Buckets", icon: FolderKanban },
  { href: "/movimientos", label: "Movimientos", icon: BarChart3 },
  { href: "/recurrentes", label: "Recurrentes", icon: Repeat2 },
];

export function DashboardNav() {
  const pathname = usePathname();
  return (
    <aside className="border-b bg-card/80 backdrop-blur md:fixed md:inset-y-0 md:flex md:w-64 md:flex-col md:border-b-0 md:border-r">
      <div className="flex h-16 items-center gap-3 px-5"><div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground"><CreditCard className="size-5" /></div><div><p className="font-semibold tracking-tight">Buckets</p><p className="text-xs text-muted-foreground">Tu dinero, claro</p></div></div>
      <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:py-6" aria-label="Navegación principal">
        {links.map(({ href, label, icon: Icon }) => { const active = href === "/" ? pathname === href : pathname.startsWith(href); return <Link key={href} href={href} className={cn("flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors", active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="size-4" />{label}</Link>; })}
      </nav>
      <div className="hidden border-t p-3 md:block"><Button variant="ghost" className="w-full justify-start gap-3 text-muted-foreground" onClick={() => signOut({ callbackUrl: "/login" })}><LogOut className="size-4" />Salir</Button></div>
    </aside>
  );
}
