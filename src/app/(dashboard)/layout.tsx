import Link from "next/link";
import { redirect } from "next/navigation";

import { auth } from "@/server/auth";
import { DashboardNav } from "@/components/dashboard-nav";
import { Toaster } from "@/components/ui/sonner";
import { QuickAddMenu } from "@/components/quick-add-menu";

// Guard de rutas autenticadas. Sin sesión -> /login.
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  return (
    <div className="ambient-glow min-h-full bg-background">
      <DashboardNav />
      <QuickAddMenu />
      <main className="app-main min-h-full px-4 pt-6 sm:px-6 md:ml-64 md:px-8 md:py-8 lg:px-10">
        <div className="mx-auto w-full max-w-7xl">
          <nav aria-label="Herramientas financieras" className="mb-4 flex flex-wrap gap-4 text-sm"><Link href="/historial">Historial</Link><Link href="/cuotas">Cuotas</Link><Link href="/reglas">Reglas</Link><Link href="/cuenta-corriente">Cuenta corriente</Link><Link href="/reportes">Reportes</Link></nav>
          {children}
        </div>
      </main>
      <Toaster />
    </div>
  );
}
