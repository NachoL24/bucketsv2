import { auth } from "@/server/auth";
import { redirect } from "next/navigation";
import { AccountDetail } from "@/components/account-detail";

export default async function AccountDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const { id } = await params;
  return <AccountDetail id={id} />;
}
