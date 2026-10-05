import { cookies } from "next/headers";
import Link from "next/link";

import { auth } from "@/server/auth";
import { getOAuthConfig, validateAuthorizationRequest } from "@/server/oauth";
import { consentCookieName, readConsentRequest } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Conectar ChatGPT · Buckets", robots: { index: false, follow: false } };

export default async function ConsentPage() {
  const config = getOAuthConfig();
  const session = await auth();
  const consent = config && session?.user?.id
    ? readConsentRequest((await cookies()).get(consentCookieName(config))?.value, session.user.id)
    : null;
  let authorization;
  if (consent) {
    try {
      authorization = validateAuthorizationRequest(new URLSearchParams(consent.query));
    } catch {
      // A registration/configuration change invalidates the pending consent.
    }
  }
  if (!authorization || !consent) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-8">
        <h1 className="text-2xl font-semibold">La solicitud de conexión venció</h1>
        <p>Vuelve a iniciar la conexión con Buckets desde ChatGPT. Si cambiaste de cuenta, vuelve a intentarlo con la cuenta que quieres conectar.</p>
        <Link href="/" className="underline">Volver a Buckets</Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 p-8">
      <div>
        <p className="mb-2 text-sm text-zinc-500">Buckets · Conexión con ChatGPT</p>
        <h1 className="text-2xl font-semibold">¿Permitir que ChatGPT acceda a Buckets?</h1>
      </div>
      <p>Estás conectando la cuenta <strong>{session?.user?.email ?? session?.user?.name ?? "actual"}</strong>.</p>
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
        <input type="hidden" name="csrf" value={consent.nonce} />
        <button type="submit" name="decision" value="allow" className="rounded-lg bg-black px-5 py-3 font-medium text-white">Autorizar conexión</button>
        <button type="submit" name="decision" value="deny" className="rounded-lg border px-5 py-3 font-medium">Cancelar</button>
      </form>
      <p className="break-all text-xs text-zinc-500">Cliente: {authorization.clientId}<br />Recurso: {authorization.resource}</p>
    </main>
  );
}
