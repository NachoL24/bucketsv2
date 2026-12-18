import { redirect } from "next/navigation";

import { auth } from "@/server/auth";
import { DashboardNav } from "@/components/dashboard-nav";
import { Toaster } from "@/components/ui/sonner";
import { OfflineSyncRuntime } from "@/components/offline-sync-runtime";
import { z } from "zod";

// Guard de rutas autenticadas. Sin sesión -> /login.
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const ownerResult = z.string().uuid().safeParse(session.user?.id);
  const ownerUserId = ownerResult.success ? ownerResult.data : null;
  return (
    <div className="buckets-web ambient-glow min-h-full bg-background">
      <OfflineSyncRuntime ownerUserId={ownerUserId} />
      <DashboardNav />
      <main className="app-main app-surface">
        <div className="mx-auto w-full max-w-7xl">
          {children}
        </div>
      </main>
      <Toaster />
    </div>
  );
}
