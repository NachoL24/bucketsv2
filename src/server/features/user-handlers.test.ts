import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { featureHandlers } from "./registry";

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  await resetDb();
  const [user, other] = await Promise.all([
    db.user.create({ data: { email: "fx-feature@example.test", passwordHash: "x" } }),
    db.user.create({ data: { email: "other-fx-feature@example.test", passwordHash: "x", fxRateUsdArs: "950" } }),
  ]);
  userId = user.id;
  otherUserId = other.id;
});

describe("user feature settings", () => {
  it("sets the reference FX rate for the authenticated owner only", async () => {
    const handlers = featureHandlers(db, userId);

    await expect(handlers.userSetFxRate({ rate: "1250.75", userId: otherUserId })).resolves.toEqual({ ok: true });

    const owner = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const other = await db.user.findUniqueOrThrow({ where: { id: otherUserId } });
    expect(owner.fxRateUsdArs?.toString()).toBe("1250.75");
    expect(other.fxRateUsdArs?.toString()).toBe("950");
  });

  it.each(["0", "-1", "NaN", "not-a-rate", ""])("rejects invalid FX rate %s", async (rate) => {
    await expect(featureHandlers(db, userId).userSetFxRate({ rate })).rejects.toThrow();
    await expect(db.user.findUniqueOrThrow({ where: { id: userId } })).resolves.toMatchObject({
      fxRateUsdArs: null,
    });
  });
});
