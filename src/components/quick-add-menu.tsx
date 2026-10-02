"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarClock, Plus, X } from "lucide-react";

const actions = [
  { href: "/movimientos/nuevo?type=income", label: "Ingreso", icon: ArrowDownLeft, color: "bg-emerald-500", x: "clamp(-140px, -34vw, -78px)", desktopX: 160, bottom: 100, desktopBottom: 112 },
  { href: "/movimientos/nuevo?type=expense", label: "Gasto", icon: ArrowUpRight, color: "bg-rose-500", x: "clamp(-62px, -15vw, -46px)", desktopX: 160, bottom: 200, desktopBottom: 192 },
  { href: "/movimientos/nuevo?type=transfer", label: "Transferencia", icon: ArrowLeftRight, color: "bg-violet-500", x: "clamp(46px, 15vw, 62px)", desktopX: 160, bottom: 200, desktopBottom: 272 },
  { href: "/recurrentes?new=1", label: "Recurrente", icon: CalendarClock, color: "bg-amber-500", x: "clamp(78px, 34vw, 140px)", desktopX: 160, bottom: 100, desktopBottom: 352 },
];

export function QuickAddMenu() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    document.documentElement.classList.toggle("quick-add-open", open);
    return () => document.documentElement.classList.remove("quick-add-open");
  }, [open]);

  const menu = mounted && open ? createPortal(
    <>
      <button type="button" aria-label="Cerrar menú de carga" onClick={() => setOpen(false)} className="fixed inset-0 z-[55] cursor-default bg-[linear-gradient(to_top,rgba(8,7,18,0.82)_0%,rgba(8,7,18,0.58)_30%,rgba(8,7,18,0.22)_58%,transparent_82%)] backdrop-blur-[5px]" />
      <div className="pointer-events-none fixed inset-0 z-[60]">
        {actions.map(({ href, label, icon: Icon, color, x, desktopX, bottom, desktopBottom }, index) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} className={`quick-add-action pointer-events-auto absolute flex flex-col items-center gap-1 transition-all duration-300 motion-safe:animate-[zaos-fade-up_360ms_ease-out_both] ${open ? "scale-100 opacity-100" : "pointer-events-none scale-0 opacity-0"}`} style={{ "--quick-add-x": x, "--quick-add-desktop-x": `${desktopX}px`, "--quick-add-bottom": `${bottom}px`, "--quick-add-desktop-bottom": `${desktopBottom}px`, transform: `translateX(-50%) scale(${open ? 1 : 0})`, transitionDelay: `${index * 45}ms` } as React.CSSProperties}>
            <span className={`flex size-16 items-center justify-center rounded-full text-white shadow-xl ring-4 ring-background/40 ${color}`}><Icon className="size-7" /></span>
            <span className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-background/95 px-3 py-1 text-sm font-semibold text-foreground shadow-lg md:left-auto md:right-full md:top-1/2 md:mr-3 md:mt-0 md:-translate-y-1/2 md:-translate-x-0">{label}</span>
          </Link>
        ))}
      </div>
    </>,
    document.body,
  ) : null;

  return (
    <>
      {menu}
      <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-[70] flex -translate-x-1/2 justify-center md:bottom-8 md:left-auto md:right-8 md:transform-none">
        <button type="button" aria-expanded={open} aria-label={open ? "Cerrar carga" : "Cargar nuevo movimiento"} onClick={() => setOpen((value) => !value)} className="relative z-[70] flex size-14 -translate-y-3 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition-all duration-300 hover:scale-105 active:scale-95 motion-safe:hover:shadow-primary/50 md:size-12 md:translate-y-0 md:rounded-xl md:border-0">
          <span className={`transition-transform duration-300 ${open ? "rotate-90" : "rotate-0"}`}>{open ? <X className="size-7" /> : <Plus className="size-7" />}</span>
        </button>
      </div>
    </>
  );
}
