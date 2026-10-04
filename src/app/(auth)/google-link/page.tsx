import { SubmitButton } from "./submit-button";
import Link from "next/link";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { googleEnabled } from "@/server/auth/google";
import { linkGoogle, unlinkGoogle } from "./actions";

export default async function GoogleLinkPage({ searchParams }: { searchParams: Promise<{ error?: string; unlinked?: string }> }) {
  const params = await searchParams;
  const session = await auth();
  const identity = googleEnabled() && session?.user?.id ? await db.googleIdentity.findUnique({ where: { userId: session.user.id } }) : null;
  return <main className="mx-auto flex w-full max-w-md flex-col gap-4 p-8">
    <h1 className="text-2xl font-semibold">Google y tu cuenta Buckets</h1>
    <p>Conservá tus cuentas, buckets y movimientos. Confirmá tu email y contraseña actuales y elegí en Google ese mismo email verificado. Después vas a poder entrar con cualquiera de los dos métodos.</p>
    {params.error && <p role="alert">No se pudo completar la vinculación. Usá tu email y contraseña actuales y elegí el mismo email en Google. Si hiciste varios intentos, esperá 15 minutos y volvé a intentar.</p>}
    {params.unlinked && <p role="status">Google fue desvinculado. Tu contraseña sigue funcionando.</p>}
    {!googleEnabled() ? <p>El acceso con Google todavía no está configurado.</p> : <form action={identity ? unlinkGoogle : linkGoogle} className="flex flex-col gap-4">
      <label>Email actual de Buckets<input name="email" type="email" autoComplete="username" defaultValue={session?.user?.email ?? ""} required maxLength={254} className="w-full rounded border px-3 py-2" /></label>
      <label>Contraseña actual<input name="password" type="password" autoComplete="current-password" minLength={8} maxLength={1024} required className="w-full rounded border px-3 py-2" /></label>
      <SubmitButton>{identity ? "Desvincular Google" : "Confirmar y vincular Google"}</SubmitButton>
    </form>}
    <p className="text-sm">No creamos una cuenta duplicada ni fusionamos cuentas distintas. Primero necesitás una cuenta Buckets con contraseña. Desvincular impide nuevos accesos con Google; no cierra sesiones ya iniciadas.</p>
    <Link href="/login" className="underline">Volver al ingreso</Link>
  </main>;
}
