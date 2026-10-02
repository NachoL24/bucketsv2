import { redirect } from "next/navigation";

import { ContactDetail } from "@/components/contact-detail";
import { auth } from "@/server/auth";

export default async function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/login");
  const { id } = await params;
  return <ContactDetail id={id} />;
}
