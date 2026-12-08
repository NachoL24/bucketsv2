import Link from "next/link";

import { registrationEnabled } from "@/server/auth/registration";
import SignupForm from "./signup-form";

export const dynamic = "force-dynamic";

export default function SignupPage() {
  if (registrationEnabled()) return <SignupForm />;

  return (
    <main className="app-surface flex min-h-screen flex-col items-center justify-center gap-4 px-5">
      <h1 className="text-2xl font-semibold">El registro está cerrado</h1>
      <Link href="/login" className="text-sm underline">Volver al inicio de sesión</Link>
    </main>
  );
}
