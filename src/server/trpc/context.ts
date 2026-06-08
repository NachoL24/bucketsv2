import { db } from "@/server/db";

// Context de tRPC: por ahora solo el db singleton.
// En Hito 1 se agrega la sesión de Auth.js (user autenticado).
export async function createTRPCContext() {
  return { db };
}

export type Context = Awaited<ReturnType<typeof createTRPCContext>>;
