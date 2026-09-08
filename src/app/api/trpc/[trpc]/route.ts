import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { auth } from "@/server/auth";
import { createTRPCRequestContext } from "@/server/trpc/request-context";
import { appRouter } from "@/server/trpc/router";

function handler(req: Request) {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: () => createTRPCRequestContext(req, () => auth()),
  });
}

export { handler as GET, handler as POST };
