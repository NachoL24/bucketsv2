import { SubmitButton } from "../google-link/submit-button";
import Link from "next/link";
import LoginForm from "./login-form";
import { googleEnabled } from "@/server/auth/google";
import { registrationEnabled } from "@/server/auth/registration";
import { safeOAuthLoginReturn } from "@/app/oauth/login-return";
import { startGoogleSignIn } from "../google-link/actions";

// Google credentials are injected at container runtime, not during next build.
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const params = await searchParams;
  const callbackUrl = safeOAuthLoginReturn(typeof params.callbackUrl === "string" ? params.callbackUrl : null);

  return <div className="flex flex-1 flex-col items-center justify-center">
    <LoginForm callbackUrl={callbackUrl} allowRegistration={registrationEnabled()} />
    {googleEnabled() && <div className="mb-8 flex w-full max-w-sm flex-col gap-3 px-8">
      <form action={startGoogleSignIn}>
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <SubmitButton>Entrar con Google</SubmitButton>
      </form>
      <Link className="text-sm underline" href="/google-link">Vincular o administrar Google en mi cuenta actual</Link>
    </div>}
  </div>;
}
