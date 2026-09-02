"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarClock, Plus, X } from "lucide-react";

const actions = [
  { href: "/movimientos?new=income", label: "Ingreso", icon: ArrowDownLeft, color: "bg-emerald-500", x: "clamp(-180px, -42vw, -95px)", bottom: 18 },
  { href: "/movimientos?new=expense", label: "Gasto", icon: ArrowUpRight, color: "bg-rose-500", x: "clamp(-78px, -18vw, -58px)", bottom: 164 },
  { href: "/movimientos?new=transfer", label: "Transferencia", icon: ArrowLeftRight, color: "bg-violet-500", x: "clamp(58px, 18vw, 78px)", bottom: 164 },
  { href: "/recurrentes?new=1", label: "Recurrente", icon: CalendarClock, color: "bg-amber-500", x: "clamp(95px, 42vw, 180px)", bottom: 18 },
];

export function QuickAddMenu() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {open && <button type="button" aria-label="Cerrar menú de carga" onClick={() => setOpen(false)} className="fixed inset-0 z-[55] cursor-default bg-background/45 backdrop-blur-[2px]" />}
      <div className="relative flex flex-1 justify-center md:my-3 md:flex-none">
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] h-52 md:absolute md:inset-auto md:bottom-16 md:left-1/2 md:h-52 md:w-80 md:-translate-x-1/2">
          {actions.map(({ href, label, icon: Icon, color, x, bottom }, index) => (
            <Link key={href} href={href} onClick={() => setOpen(false)} className={`pointer-events-auto absolute left-1/2 flex flex-col items-center gap-1 transition-all duration-300 ${open ? "scale-100 opacity-100" : "pointer-events-none scale-0 opacity-0"}`} style={{ left: `calc(50% + ${x})`, bottom: `${bottom}px`, transform: `translateX(-50%) scale(${open ? 1 : 0})`, transitionDelay: `${index * 45}ms` }}>
              <span className={`flex size-16 items-center justify-center rounded-full text-white shadow-xl ring-4 ring-background/40 ${color}`}><Icon className="size-7" /></span>
              <span className="whitespace-nowrap rounded-full bg-background/95 px-3 py-1 text-sm font-semibold text-foreground shadow-lg">{label}</span>
            </Link>
          ))}
        </div>
        <button type="button" aria-expanded={open} aria-label={open ? "Cerrar carga" : "Cargar nuevo movimiento"} onClick={() => setOpen((value) => !value)} className={`relative z-[70] flex size-14 -translate-y-3 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition-transform duration-300 hover:scale-105 ${open ? "rotate-90" : "rotate-0"} md:size-12 md:translate-y-0 md:rounded-xl md:border-0`}>
          {open ? <X className="size-7" /> : <Plus className="size-7" />}
        </button>
      </div>
    </>
  );
}
