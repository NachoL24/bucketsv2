import { NotificacionesPage } from "@/features/notifications/web-page";
import { auth } from "@/server/auth";

export default async function NotificacionesRoute() {
  const session = await auth();
  return <NotificacionesPage ownerUserId={session?.user.id} />;
}
