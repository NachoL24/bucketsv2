import { SubmitButton } from "../google-link/submit-button";
import Link from "next/link";
import LoginForm from "./login-form";
import { googleEnabled } from "@/server/auth/google";
import { startGoogleSignIn } from "../google-link/actions";

// Google credentials are injected at container runtime, not during next build.
export const dynamic = "force-dynamic";

export default function LoginPage() {
  return <div className="flex flex-1 flex-col items-center justify-center">
    <LoginForm />
    {googleEnabled() && <div className="mb-8 flex w-full max-w-sm flex-col gap-3 px-8">
      <form action={startGoogleSignIn}><SubmitButton>Entrar con Google</SubmitButton></form>
      <Link className="text-sm underline" href="/google-link">Vincular o administrar Google en mi cuenta actual</Link>
    </div>}
  </div>;
}
