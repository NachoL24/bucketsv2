import { cookies } from "next/headers";
import { ConsentView } from "@/features/connections/consent";

import { auth } from "@/server/auth";
import { getOAuthConfig, validateAuthorizationRequest } from "@/server/oauth";
import { consentCookieName, readConsentRequest } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Conectar ChatGPT · Buckets", robots: { index: false, follow: false } };

export default async function ConsentPage() {
  const config = getOAuthConfig();
  const session = await auth();
  const consent = config && session?.user?.id
    ? readConsentRequest((await cookies()).get(consentCookieName(config))?.value, session.user.id)
    : null;
  let authorization;
  if (consent) {
    try {
      authorization = validateAuthorizationRequest(new URLSearchParams(consent.query));
    } catch {
      // A registration/configuration change invalidates the pending consent.
    }
  }
  return <ConsentView authorization={authorization} csrf={consent?.nonce} accountLabel={session?.user?.email ?? session?.user?.name ?? "actual"} />;
}
