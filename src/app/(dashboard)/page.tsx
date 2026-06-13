import { auth } from "@/server/auth";
import { DashboardOverview } from "@/components/dashboard-overview";

export default async function DashboardHome() {
  const session = await auth();
  const greeting = session?.user?.name ?? session?.user?.email ?? "";
  return <DashboardOverview greeting={greeting} />;
}
