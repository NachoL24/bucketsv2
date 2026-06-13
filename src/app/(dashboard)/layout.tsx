import { redirect } from "next/navigation";

import { auth } from "@/server/auth";
import { DashboardNav } from "@/components/dashboard-nav";
import { Toaster } from "@/components/ui/sonner";

// Guard de rutas autenticadas. Sin sesión -> /login.
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) {
    redirect("/login");
  }
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <DashboardNav />
      <main className="mx-auto w-full max-w-3xl flex-1 p-4 sm:p-6">
        {children}
      </main>
      <Toaster />
    </div>
  );
}
