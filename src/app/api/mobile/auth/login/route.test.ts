import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { resetDb } from "@/test/reset-db";
import { POST } from "./route";

describe("POST /api/mobile/auth/login", () => {
  beforeEach(async () => {
    await resetDb();
    await db.user.create({
      data: {
        email: "mobile@buckets.app",
        passwordHash: await hashPassword("password123"),
        timezone: "America/Argentina/Buenos_Aires",
      },
    });
  });

  it("rejects invalid credentials", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "wrong-password" }),
    }));
    expect(response.status).toBe(401);
  });

  it("returns a mobile token for the same credentials accepted by web login", async () => {
    const response = await POST(new Request("http://localhost/api/mobile/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "mobile@buckets.app", password: "password123" }),
    }));
    expect(response.status).toBe(200);
    const data = await response.json() as { token: string; user: { email: string } };
    expect(data.token).toMatch(/^bkt_live_/);
    expect(data.user.email).toBe("mobile@buckets.app");
    expect(await db.apiKey.count()).toBe(1);
  });
});
