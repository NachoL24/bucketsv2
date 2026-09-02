"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarClock, Plus, X } from "lucide-react";

const actions = [
  { href: "/movimientos?new=income", label: "Ingreso", icon: ArrowDownLeft, color: "bg-emerald-500" },
  { href: "/movimientos?new=expense", label: "Gasto", icon: ArrowUpRight, color: "bg-rose-500" },
  { href: "/movimientos?new=transfer", label: "Transferencia", icon: ArrowLeftRight, color: "bg-violet-500" },
  { href: "/recurrentes?new=1", label: "Recurrente", icon: CalendarClock, color: "bg-amber-500" },
];

export function QuickAddMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex flex-1 justify-center md:my-3 md:flex-none">
      <div className={`pointer-events-none absolute bottom-16 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-3 transition-all duration-300 md:bottom-auto md:left-20 md:top-1/2 md:-translate-y-1/2 md:translate-x-0 md:flex-row md:items-center ${open ? "pointer-events-auto opacity-100" : "opacity-0"}`}>
        {actions.map(({ href, label, icon: Icon, color }, index) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} className={`group flex items-center gap-2 transition-all duration-300 ${open ? "translate-y-0 scale-100" : "translate-y-4 scale-50"}`} style={{ transitionDelay: `${index * 45}ms` }}>
            <span className={`flex size-14 items-center justify-center rounded-full text-white shadow-lg ${color}`}><Icon className="size-6" /></span>
            <span className="rounded-lg bg-sidebar px-2 py-1 text-xs font-semibold text-foreground shadow-md md:hidden">{label}</span>
          </Link>
        ))}
      </div>
      <button type="button" aria-expanded={open} aria-label={open ? "Cerrar carga" : "Cargar nuevo movimiento"} onClick={() => setOpen((value) => !value)} className="relative z-[70] flex size-14 -translate-y-3 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition-transform duration-300 hover:scale-105 md:size-12 md:translate-y-0 md:rounded-xl md:border-0">
        {open ? <X className="size-7" /> : <Plus className="size-7" />}
      </button>
    </div>
  );
}
