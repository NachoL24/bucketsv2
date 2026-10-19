import { auth } from "@/server/auth";
import { MovimientosPage } from "@/components/movimientos-page";

export default async function MovimientosRoute() {
  const session = await auth();
  return <MovimientosPage userId={session?.user.id} />;
}
