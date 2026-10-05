"use client";

import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { safeOAuthLoginReturn } from "@/app/oauth/login-return";

export default function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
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
    <main className="flex flex-1 items-center justify-center p-8">
      <form className="flex w-full max-w-sm flex-col gap-4" onSubmit={onSubmit}>
        <h1 className="text-2xl font-semibold">Entrar</h1>
        <input
          className="rounded border px-3 py-2"
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className="rounded border px-3 py-2"
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button
          className="rounded bg-black py-2 text-white disabled:opacity-50"
          type="submit"
          disabled={pending}
        >
          {pending ? "Entrando..." : "Entrar"}
        </button>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <a className="text-sm text-zinc-600 underline" href="/signup">
          Crear cuenta
        </a>
      </form>
    </main>
  );
}
