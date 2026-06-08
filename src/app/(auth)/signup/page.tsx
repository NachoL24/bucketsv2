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
    <main className="flex flex-1 items-center justify-center p-8">
      <form
        className="flex w-full max-w-sm flex-col gap-4"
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
          placeholder="Password (mín. 8)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          required
        />
        <input
          className="rounded border px-3 py-2"
          type="text"
          placeholder="Nombre (opcional)"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <button
          className="rounded bg-black py-2 text-white disabled:opacity-50"
          type="submit"
          disabled={signup.isPending}
        >
          {signup.isPending ? "Creando..." : "Crear cuenta"}
        </button>
        {signup.error && (
          <p className="text-sm text-red-600">{signup.error.message}</p>
        )}
        <a className="text-sm text-zinc-600 underline" href="/login">
          Ya tengo cuenta
        </a>
      </form>
    </main>
  );
}
