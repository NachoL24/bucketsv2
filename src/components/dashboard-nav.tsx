"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const links = [
  { href: "/", label: "Resumen" },
  { href: "/cuentas", label: "Cuentas" },
  { href: "/buckets", label: "Buckets" },
  { href: "/movimientos", label: "Movimientos" },
  { href: "/recurrentes", label: "Recurrentes" },
];

export function DashboardNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-wrap items-center gap-x-1 gap-y-2 border-b px-4 py-3">
      <span className="mr-4 font-semibold">Buckets</span>
      {links.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm transition-colors",
            pathname === l.href
              ? "bg-secondary font-medium"
              : "text-muted-foreground hover:bg-secondary/50",
          )}
        >
          {l.label}
        </Link>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        onClick={() => signOut({ callbackUrl: "/login" })}
      >
        Salir
      </Button>
    </nav>
  );
}
