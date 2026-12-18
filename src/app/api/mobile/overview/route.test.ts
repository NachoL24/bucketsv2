import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { issueMobileSession } from "@/server/auth/mobile-sessions";
import { GET, OPTIONS } from "./route";

beforeEach(resetDb);
describe("mobile overview", () => {
  it.each([undefined, "Bearer bkt_mobile_at_invalid", "Basic ignored"])("rejects invalid auth: %s", async (authorization) => {
    const response = await GET(new Request("http://localhost/api/mobile/overview", { headers: authorization ? { authorization } : undefined }));
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
  it("reads only the bearer user's canonical overview and permits the local origin", async () => {
    const user = await db.user.create({ data: { email: "mobile-overview@test.local", passwordHash: "synthetic" } });
    const other = await db.user.create({ data: { email: "other-overview@test.local", passwordHash: "synthetic" } });
    await db.account.create({ data: { userId: user.id, name: "Visible", type: "cash", currency: "ARS" } });
    await db.account.create({ data: { userId: other.id, name: "Private", type: "cash", currency: "USD" } });
    await db.budgetMonthClose.create({ data: {
      userId: other.id, month: "2026-11", cutoff: new Date("2026-12-01T03:00:00Z"),
      formatVersion: 1, currency: "ARS", previewHash: "synthetic",
      snapshot: { offsets: [], nativeCashOffsets: [], protectedAccountIds: [], protectedBuckets: [] },
    } });
    for (const [owner, resaleValue] of [[user, "7500"], [other, "999000"]] as const) {
      await db.wealthAsset.create({ data: {
        userId: owner.id, name: "Bien de prueba", resaleValue, currency: "ARS",
        valuedOn: new Date("2026-12-01"), debtKind: "none",
      } });
    }
    const session = await issueMobileSession(db, user.id, "Synthetic");
    const response = await GET(new Request("http://localhost/api/mobile/overview", { headers: { authorization: `Bearer ${session.accessToken}`, origin: "https://localhost" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://localhost");
    const data = await response.json();
    expect(data.accounts.map((a: { name: string }) => a.name)).toEqual(["Visible"]);
    expect(data).not.toHaveProperty("accessToken");
    expect(data.assignment).toEqual({ status: "no_confirmed_protection" });
    expect(data.balanceSheet).toMatchObject({ accountsArs: "0", totalArs: "7500" });
    expect(data.balanceSheet).not.toHaveProperty("assets");
  });
  it("advertises GET preflight only to the local origin", () => {
    for (const origin of ["https://localhost", "https://foreign.test", "null"]) {
      const response = OPTIONS(new Request("http://localhost/api/mobile/overview", { headers: { origin } }));
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin === "https://localhost" ? origin : null);
      if (origin === "https://localhost") expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    }
  });
});
