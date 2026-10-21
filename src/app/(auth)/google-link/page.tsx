import { GoogleLinkView } from "@/features/connections/google";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { googleEnabled } from "@/server/auth/google";
import { linkGoogle, unlinkGoogle } from "./actions";

export default async function GoogleLinkPage({ searchParams }: { searchParams: Promise<{ error?: string; unlinked?: string }> }) {
  const params = await searchParams;
  const session = await auth();
  const identity = googleEnabled() && session?.user?.id ? await db.googleIdentity.findUnique({ where: { userId: session.user.id } }) : null;
  return <GoogleLinkView enabled={googleEnabled()} linked={!!identity} email={session?.user?.email ?? ""} error={params.error} unlinked={params.unlinked} action={identity ? unlinkGoogle : linkGoogle} />;
}
