import { auth } from "@/server/auth";

export default async function DashboardHome() {
  const session = await auth();
  const name = session?.user?.name ?? session?.user?.email ?? "";

  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <p className="text-lg">Hola, {name}. Buckets está en construcción.</p>
    </main>
  );
}
