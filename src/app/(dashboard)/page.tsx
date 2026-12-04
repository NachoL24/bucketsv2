import Link from "next/link";
import { auth } from "@/server/auth";
import { DashboardOverview } from "@/components/dashboard-overview";
import { redirect } from "next/navigation";

export default async function DashboardHome() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const greeting = session?.user?.name ?? session?.user?.email ?? "";
  return (
    <>
      <div className="mb-4 flex justify-end">
        <Link href="/presupuesto/cierre" className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
          Previsualizar cierre
        </Link>
      </div>
      <DashboardOverview greeting={greeting} userId={session.user.id} />
    </>
  );
}
