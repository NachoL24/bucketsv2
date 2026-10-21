import React from "react";
import Link from "next/link";

type Authorization = { scopes: string[]; clientId: string; resource: string };
export function ConsentView({ authorization, csrf, accountLabel = "actual" }: { authorization?: Authorization; csrf?: string; accountLabel?: string }) {
  if (!authorization || !csrf) {
    return (
      <main className="app-surface py-24 mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-8">
        <h1 className="text-2xl font-semibold">La solicitud de conexión venció</h1>
        <p>Vuelve a iniciar la conexión con Buckets desde ChatGPT. Si cambiaste de cuenta, vuelve a intentarlo con la cuenta que quieres conectar.</p>
        <Link href="/" className="underline">Volver a Buckets</Link>
      </main>
    );
  }

  return (
    <main className="app-surface py-24 mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 p-8">
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Buckets · Conexión con ChatGPT</p>
        <h1 className="text-2xl font-semibold">¿Permitir que ChatGPT acceda a Buckets?</h1>
      </div>
      <p>Estás conectando la cuenta <strong>{accountLabel}</strong>.</p>
      <section className="rounded-xl border p-5" aria-labelledby="permissions-heading">
        <h2 id="permissions-heading" className="mb-3 font-semibold">Permisos solicitados</h2>
        <ul className="list-disc space-y-3 pl-5">
          {authorization.scopes.includes("buckets:read") && (
            <li><strong>Consultar tus datos:</strong> leer cuentas, saldos, buckets, movimientos, recuperos y recordatorios.</li>
          )}
          {authorization.scopes.includes("buckets:write") && (
            <li><strong>Modificar tus datos:</strong> crear y modificar información financiera y eliminar movimientos mediante las herramientas habilitadas en Buckets.</li>
          )}
        </ul>
      </section>
      <p className="text-sm">ChatGPT podrá recibir los datos financieros que consulte y mantener el acceso hasta que la conexión venza o la revoques. Puedes revocarla en <Link href="/oauth/connections" className="underline">Conexiones</Link>.</p>
      <form action="/oauth/authorize" method="post" className="flex flex-wrap gap-3">
        <input type="hidden" name="csrf" value={csrf} />
        <button type="submit" name="decision" value="allow" className="rounded-lg bg-primary px-5 py-3 font-medium text-primary-foreground">Autorizar conexión</button>
        <button type="submit" name="decision" value="deny" className="rounded-lg border px-5 py-3 font-medium">Cancelar</button>
      </form>
      <p className="break-all text-xs text-muted-foreground">Cliente: {authorization.clientId}<br />Recurso: {authorization.resource}</p>
    </main>
  );
}
