import React from "react";
import Link from "next/link";

type Grant = { id: string; clientId: string; scopes: string[]; createdAt: Date; expiresAt: Date; lastUsedAt: Date | null; csrf: string };
function displayDate(date: Date) {
  return new Intl.DateTimeFormat("es", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

export function ConnectionsView({ grants }: { grants: Grant[] }) {
  return (
    <main className="app-surface py-24 mx-auto w-full max-w-2xl p-6 sm:p-10">
      <Link href="/" className="text-sm underline">Volver a Buckets</Link>
      <h1 className="mb-3 mt-6 text-2xl font-semibold">Conexiones con ChatGPT</h1>
      <p className="mb-6">Revoca una conexión para impedir que siga consultando o modificando tus datos. Para volver a usarla, tendrás que autorizarla de nuevo.</p>
      {grants.length === 0 ? <p className="rounded-xl border p-5">No tienes conexiones activas.</p> : (
        <ul className="space-y-4">
          {grants.map((grant) => (
            <li key={grant.id} className="rounded-xl border p-5">
              <h2 className="font-semibold">ChatGPT</h2>
              <p className="mt-1 break-all text-xs text-muted-foreground">Cliente: {grant.clientId}</p>
              <p className="mt-3 text-sm">Permisos: {grant.scopes.map((scope) => scope === "buckets:read" ? "consultar datos" : "modificar datos").join(", ")}</p>
              <p className="mt-1 text-sm">Conectada: {displayDate(grant.createdAt)} · Vence: {displayDate(grant.expiresAt)}</p>
              {grant.lastUsedAt && <p className="mt-1 text-sm">Último uso: {displayDate(grant.lastUsedAt)}</p>}
              <form action="/oauth/connections/revoke" method="post" className="mt-4">
                <input type="hidden" name="grant_id" value={grant.id} />
                <input type="hidden" name="csrf" value={grant.csrf} />
                <button type="submit" className="rounded-lg border border-destructive/40 px-4 py-2 font-medium text-destructive">Revocar conexión</button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
