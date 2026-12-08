"use client";

import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { safeOAuthLoginReturn } from "@/app/oauth/login-return";

export default function LoginForm({ callbackUrl, allowRegistration = false }: { callbackUrl?: string; allowRegistration?: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const res = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });
    setPending(false);
    if (res?.error) {
      setError("Email o password incorrectos.");
      return;
    }
    router.push(safeOAuthLoginReturn(callbackUrl));
    router.refresh();
  }

  return (
    <main className="app-surface flex min-h-screen items-center justify-center px-5 py-24">
      <form className="auth-form flex w-full max-w-sm flex-col gap-4 rounded-2xl border bg-card p-6" onSubmit={onSubmit}>
        <h1 className="text-2xl font-semibold">Entrar</h1>
        <label htmlFor="auth-email">Email</label>
        <input
          id="auth-email"
          autoComplete="email"
          className="rounded border px-3 py-2"
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <label htmlFor="auth-password">Contraseña</label>
        <input
          id="auth-password"
          autoComplete="current-password"
          className="rounded border px-3 py-2"
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button
          className="rounded bg-primary py-2 text-primary-foreground disabled:opacity-50"
          type="submit"
          disabled={pending}
        >
          {pending ? "Entrando..." : "Entrar"}
        </button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {allowRegistration && (
          <a className="text-sm text-muted-foreground underline" href="/signup">
            Crear cuenta
          </a>
        )}
      </form>
    </main>
  );
}
