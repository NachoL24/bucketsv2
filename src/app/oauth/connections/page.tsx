import { ConnectionsView } from "@/features/connections/list";
import { redirect } from "next/navigation";

import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { listOAuthGrants } from "@/server/oauth";
import { createRevocationCsrf } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Conexiones · Buckets", robots: { index: false, follow: false } };

export default async function ConnectionsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Foauth%2Fconnections");
  const grants = await listOAuthGrants(db, session.user.id);

  return <ConnectionsView grants={grants.map((grant) => ({ ...grant, csrf: createRevocationCsrf(session.user.id, grant.id) }))} />;
}
