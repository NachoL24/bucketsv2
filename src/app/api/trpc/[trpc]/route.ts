import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { auth } from "@/server/auth";
import { createTRPCContext } from "@/server/trpc/context";
import { appRouter } from "@/server/trpc/router";

function handler(req: Request) {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    // auth() lee la cookie de sesión vía next/headers (hay request scope acá).
    createContext: async () => createTRPCContext({ session: await auth() }),
  });
}

export { handler as GET, handler as POST };
