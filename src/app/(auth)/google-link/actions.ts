"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/server/auth";
import { db } from "@/server/db";
import { safeOAuthLoginReturn } from "@/app/oauth/login-return";
import { createGoogleLinkIntent, clearGoogleLinkIntentCookie, googleEnabled, verifyLinkCredentials } from "@/server/auth/google";

export async function startGoogleSignIn(form: FormData) {
  if (!googleEnabled()) redirect("/login");
  const callbackUrl = form.get("callbackUrl");
  const redirectTo = safeOAuthLoginReturn(typeof callbackUrl === "string" ? callbackUrl : null);
  await clearGoogleLinkIntentCookie();
  await signIn("google", { redirectTo });
}

export async function linkGoogle(form: FormData) {
  if (!googleEnabled()) redirect("/google-link?error=disabled");
  const user = await verifyLinkCredentials(form.get("email"), form.get("password"), await headers());
  if (!user) redirect("/google-link?error=credentials");
  const session = await auth();
  if (session?.user?.id && session.user.id !== user.id) redirect("/google-link?error=credentials");
  await createGoogleLinkIntent(user);
  await signIn("google", { redirectTo: "/" });
}

export async function unlinkGoogle(form: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await verifyLinkCredentials(form.get("email"), form.get("password"), await headers());
  if (!user || user.id !== session.user.id) redirect("/google-link?error=credentials");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
    await tx.googleLinkIntent.deleteMany({ where: { userId: user.id } });
    await tx.googleIdentity.deleteMany({ where: { userId: user.id } });
  });
  await clearGoogleLinkIntentCookie();
  redirect("/google-link?unlinked=1");
}
