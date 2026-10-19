import { auth } from "@/server/auth";
import { MovimientosPage } from "@/components/movimientos-page";

export default async function NuevoMovimientoPage() {
  const session = await auth();
  return <MovimientosPage dedicated userId={session?.user.id} />;
}
