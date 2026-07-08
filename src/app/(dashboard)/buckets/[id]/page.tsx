import { auth } from "@/server/auth";
import { redirect } from "next/navigation";
import { BucketDetail } from "@/components/bucket-detail";

export default async function BucketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const { id } = await params;
  return <BucketDetail id={id} />;
}
