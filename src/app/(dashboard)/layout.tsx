import { redirect } from "next/navigation";

import { auth } from "@/server/auth";
import { DashboardNav } from "@/components/dashboard-nav";
import { Toaster } from "@/components/ui/sonner";
import { NotificationsShortcut } from "@/components/notifications-shortcut";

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
      <main className="app-main min-h-full px-4 pt-6 sm:px-6 md:ml-64 md:px-8 md:py-8 lg:px-10">
        <div className="mx-auto w-full max-w-7xl">
          <NotificationsShortcut />
          {children}
        </div>
      </main>
      <Toaster />
    </div>
  );
}
