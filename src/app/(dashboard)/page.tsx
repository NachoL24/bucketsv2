import { auth } from "@/server/auth";
import { DashboardOverview } from "@/components/dashboard-overview";
import { redirect } from "next/navigation";

export default async function DashboardHome() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const greeting = session?.user?.name ?? session?.user?.email ?? "";
  return <DashboardOverview greeting={greeting} userId={session.user.id} />;
}
