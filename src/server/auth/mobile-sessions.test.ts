import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { issueMobileSession, validateMobileAccessToken } from "./mobile-sessions";

describe("mobile sessions", () => {
  beforeEach(resetDb);

  it("validates a newly issued opaque access token without persisting its raw value", async () => {
    const user = await db.user.create({
      data: { email: "access@buckets.app", passwordHash: "hash", timezone: "America/Argentina/Buenos_Aires" },
    });
    const session = await issueMobileSession(db, user.id, "Pixel");

    await expect(validateMobileAccessToken(db, session.accessToken)).resolves.toMatchObject({ user: { id: user.id } });
    const stored = await db.mobileRefreshSession.findUniqueOrThrow({ where: { id: session.sessionId } });
    expect(stored.accessTokenHash).not.toBe(session.accessToken);
    expect(stored.tokenHash).not.toBe(session.refreshToken);
  });

  it("rejects an access token once its mobile session is revoked", async () => {
    const user = await db.user.create({
      data: { email: "revoked@buckets.app", passwordHash: "hash", timezone: "America/Argentina/Buenos_Aires" },
    });
    const session = await issueMobileSession(db, user.id, "Pixel");
    await db.mobileRefreshSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } });

    await expect(validateMobileAccessToken(db, session.accessToken)).resolves.toBeNull();
  });
});
