import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { issueMobileSession, rotateMobileRefreshToken, validateMobileAccessToken } from "@/server/auth/mobile-sessions";
import { resetDb } from "@/test/reset-db";
import { POST } from "./route";

describe("POST /api/mobile/auth/logout", () => {
  beforeEach(resetDb);

  it.each([undefined, "Basic ignored", "Bearer bkt_mobile_at_invalid"]) 
    ("rejects missing or invalid bearer credentials: %s", async (authorization) => {
      const response = await POST(new Request("http://localhost/api/mobile/auth/logout", {
        method: "POST",
        headers: authorization ? { authorization } : undefined,
      }));

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Invalid credentials" });
    });

  it("returns 204 and revokes only the mobile session represented by the access token", async () => {
    const user = await db.user.create({
      data: { email: "logout@buckets.app", passwordHash: "hash", timezone: "America/Argentina/Buenos_Aires" },
    });
    const current = await issueMobileSession(db, user.id, "Current device");
    const other = await issueMobileSession(db, user.id, "Other device");

    const response = await POST(new Request("http://localhost/api/mobile/auth/logout", {
      method: "POST",
      headers: { authorization: `Bearer ${current.accessToken}` },
    }));

    expect(response.status).toBe(204);
    expect(await validateMobileAccessToken(db, current.accessToken)).toBeNull();
    await expect(rotateMobileRefreshToken(db, current.refreshToken)).resolves.toBeNull();
    await expect(validateMobileAccessToken(db, other.accessToken)).resolves.toMatchObject({ user: { id: user.id } });
    await expect(rotateMobileRefreshToken(db, other.refreshToken)).resolves.toMatchObject({ sessionId: expect.any(String) });
  });
});
