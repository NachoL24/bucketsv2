import type { Session } from "next-auth";

import { db } from "@/server/db";

export interface CreateContextOptions {
  /** Sesión ya resuelta en el borde (route handler vía auth()). Null si anónimo. */
  session: Session | null;
}

// Context de tRPC. La sesión se resuelve AFUERA (en el route handler, que tiene
// request scope) y se inyecta acá. Así el context queda puro y testeable sin
// montar cookies ni request — los tests pasan una sesión fake o null.
export async function createTRPCContext(opts: CreateContextOptions) {
  return { db, session: opts.session };
}

export type Context = Awaited<ReturnType<typeof createTRPCContext>>;
