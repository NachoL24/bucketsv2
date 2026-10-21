"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { api } from "@/trpc/react";

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");

  const signup = api.user.signup.useMutation({
    onSuccess: () => router.push("/login"),
  });

  return (
    <main className="app-surface flex min-h-screen items-center justify-center px-5 py-24">
      <form
        className="auth-form flex w-full max-w-sm flex-col gap-4 rounded-2xl border bg-card p-6"
        onSubmit={(e) => {
          e.preventDefault();
          signup.mutate({
            email,
            password,
            displayName: displayName || undefined,
          });
        }}
      >
        <h1 className="text-2xl font-semibold">Crear cuenta</h1>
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
          autoComplete="new-password"
          className="rounded border px-3 py-2"
          type="password"
          placeholder="Password (mín. 8)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          required
        />
        <label htmlFor="auth-name">Nombre (opcional)</label>
        <input
          id="auth-name"
          autoComplete="name"
          className="rounded border px-3 py-2"
          type="text"
          placeholder="Nombre (opcional)"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <button
          className="rounded bg-primary py-2 text-primary-foreground disabled:opacity-50"
          type="submit"
          disabled={signup.isPending}
        >
          {signup.isPending ? "Creando..." : "Crear cuenta"}
        </button>
        {signup.error && (
          <p className="text-sm text-destructive">{signup.error.message}</p>
        )}
        <a className="text-sm text-muted-foreground underline" href="/login">
          Ya tengo cuenta
        </a>
      </form>
    </main>
  );
}
