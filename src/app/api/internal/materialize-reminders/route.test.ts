import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { POST } from "./route";

describe("POST /api/internal/materialize-reminders", () => {
  const originalSecret = process.env.CRON_SECRET;
  let userId: string;
  let accountId: string;
  let bucketId: string;

  beforeEach(async () => {
    await resetDb();
    process.env.CRON_SECRET = "super-secret-cron-token";

    userId = (await db.user.create({
      data: { email: "cron-test@buckets.app", passwordHash: "dummy", timezone: "America/Argentina/Buenos_Aires" },
    })).id;
    accountId = (await db.account.create({
      data: { userId, name: "Cash", type: "cash", currency: "ARS" },
    })).id;
    bucketId = (await db.bucket.create({
      data: { userId, name: "Services", currency: "ARS" },
    })).id;
  });

  afterEach(() => {
    process.env.CRON_SECRET = originalSecret;
  });

  it("returns 401 when Authorization header is missing", async () => {
    const request = new Request("http://localhost/api/internal/materialize-reminders", {
      method: "POST",
    });

    const response = await POST(request);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("unauthorized");
  });

  it("returns 401 when Authorization header has invalid secret", async () => {
    const request = new Request("http://localhost/api/internal/materialize-reminders", {
      method: "POST",
      headers: { authorization: "Bearer wrong-secret" },
    });

    const response = await POST(request);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("unauthorized");
  });

  it("returns 401 when CRON_SECRET is not configured on server", async () => {
    delete process.env.CRON_SECRET;

    const request = new Request("http://localhost/api/internal/materialize-reminders", {
      method: "POST",
      headers: { authorization: "Bearer super-secret-cron-token" },
    });

    const response = await POST(request);
    expect(response.status).toBe(401);
  });

  it("returns 200 with created count and materializes overdue rules", async () => {
    // Create an overdue rule
    const rule = await db.recurrentRule.create({
      data: {
        userId,
        accountId,
        bucketId,
        name: "Internet Fiber",
        amountExpected: "15000",
        currency: "ARS",
        frequency: "monthly",
        dayOfMonth: 1,
        nextRunAt: new Date("2026-01-01T12:00:00.000Z"),
        active: true,
      },
    });

    const request = new Request("http://localhost/api/internal/materialize-reminders", {
      method: "POST",
      headers: { authorization: "Bearer super-secret-cron-token" },
    });

    const response = await POST(request);
    expect(response.status).toBe(200);

    const data = (await response.json()) as { created: number };
    expect(data.created).toBeGreaterThanOrEqual(1);

    const reminders = await db.reminder.findMany({ where: { recurrentRuleId: rule.id } });
    expect(reminders.length).toBeGreaterThanOrEqual(1);
    expect(reminders[0]?.description).toBe("Internet Fiber");
    expect(reminders[0]?.status).toBe("pending");
  });
});
