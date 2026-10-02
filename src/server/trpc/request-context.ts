import type { Session } from "next-auth";

import { resolveSessionFromRequestAuth } from "@/server/auth/mobile-access-session";
import { validateMobileAccessToken } from "@/server/auth/mobile-sessions";
import { db } from "@/server/db";

import { createTRPCContext } from "./context";

/** Resolves cookie or mobile Bearer auth before creating the tRPC context. */
export async function createTRPCRequestContext(
  request: Request,
  resolveCookieSession: () => Promise<Session | null>,
) {
  const session = await resolveSessionFromRequestAuth({
    authorization: request.headers.get("authorization"),
    resolveCookieSession,
    validateAccessToken: (accessToken) => validateMobileAccessToken(db, accessToken),
  });
  return createTRPCContext({ session });
}
