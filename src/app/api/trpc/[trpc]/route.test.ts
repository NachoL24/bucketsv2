import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

import { db } from "@/server/db";
import { issueMobileSession } from "@/server/auth/mobile-sessions";
import { resetDb } from "@/test/reset-db";
import { createTRPCRequestContext } from "@/server/trpc/request-context";

describe("tRPC route request context", () => {
  beforeEach(resetDb);

  it("uses the bearer mobile session for the tRPC context", async () => {
    const user = await db.user.create({
      data: { email: "trpc-mobile@buckets.app", passwordHash: "hash", displayName: "Mobile", timezone: "America/Argentina/Buenos_Aires" },
    });
    const mobile = await issueMobileSession(db, user.id);
    const cookieSession = vi.fn<() => Promise<Session | null>>();

    const context = await createTRPCRequestContext(new Request("http://localhost/api/trpc/user.me", {
      headers: { authorization: `Bearer ${mobile.accessToken}` },
    }), cookieSession);

    expect(context.session).toMatchObject({ user: { id: user.id, email: user.email, name: "Mobile" } });
    expect(cookieSession).not.toHaveBeenCalled();
  });

  it("does not use a valid cookie session when the supplied bearer token is invalid", async () => {
    const cookieSession: Session = { user: { id: "cookie-user" }, expires: "2099-01-01" };
    const getCookieSession = vi.fn().mockResolvedValue(cookieSession);

    const context = await createTRPCRequestContext(new Request("http://localhost/api/trpc/user.me", {
      headers: { authorization: "Bearer bkt_mobile_at_invalid" },
    }), getCookieSession);

    expect(context.session).toBeNull();
    expect(getCookieSession).not.toHaveBeenCalled();
  });
});
