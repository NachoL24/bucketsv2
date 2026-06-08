import { redirect } from "next/navigation";

import { auth } from "@/server/auth";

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
  return <>{children}</>;
}
