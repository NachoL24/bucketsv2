"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { BarChart3, CreditCard, FolderKanban, House, LogOut, Users, WalletCards } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const links = [
  { href: "/", label: "Resumen", icon: House },
  { href: "/cuentas", label: "Cuentas", icon: WalletCards },
  { href: "/buckets", label: "Buckets", icon: FolderKanban },
  { href: "/movimientos", label: "Movimientos", icon: BarChart3 },
  { href: "/contactos", label: "Contactos", icon: Users, desktopOnly: true },
];

export function DashboardNav() {
  const pathname = usePathname();
  return (
    <aside className="app-bottom-nav fixed inset-x-0 bottom-0 z-50 border-t bg-sidebar/95 shadow-[0_-8px_30px_oklch(0_0_0/18%)] backdrop-blur-xl md:inset-y-0 md:right-auto md:flex md:w-64 md:flex-col md:border-b-0 md:border-r md:shadow-none">
      <div className="hidden h-16 items-center gap-3 px-5 md:flex"><div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground"><CreditCard className="size-5" /></div><div><p className="font-semibold tracking-tight">Buckets</p><p className="text-xs text-muted-foreground">Tu dinero, claro</p></div></div>
      <nav className="flex justify-around gap-1 px-1 py-2 md:flex-1 md:flex-col md:justify-start md:overflow-visible md:px-3 md:py-6" aria-label="Navegación principal">
        {links.slice(0, 2).map(({ href, label, icon: Icon, desktopOnly }) => { const active = href === "/" ? pathname === href : pathname.startsWith(href); return <Link key={href} href={href} className={cn("flex min-h-12 min-w-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1 text-[10px] font-medium transition-colors md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-3 md:px-3 md:py-2.5 md:text-sm", desktopOnly && "hidden md:flex", active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="size-4" />{label}</Link>; })}
        {links.slice(2).map(({ href, label, icon: Icon, desktopOnly }) => { const active = href === "/" ? pathname === href : pathname.startsWith(href); return <Link key={href} href={href} className={cn("flex min-h-12 min-w-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1 text-[10px] font-medium transition-colors md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-3 md:px-3 md:py-2.5 md:text-sm", desktopOnly && "hidden md:flex", active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="size-4" />{label}</Link>; })}
      </nav>
      <div className="hidden border-t p-3 md:block"><Button variant="ghost" className="w-full justify-start gap-3 text-muted-foreground" onClick={() => signOut({ callbackUrl: "/login" })}><LogOut className="size-4" />Salir</Button></div>
    </aside>
  );
}
