import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { searchMovements, exportMovements, csvCell } from "./history";
let userId: string;
beforeEach(async () => {
  await resetDb();
  userId = (
    await db.user.create({
      data: { email: "synthetic-history@example.test", passwordHash: "x" },
    })
  ).id;
});
describe("movement history", () => {
  it("searches beyond 50 rows, keeps ownership and currency totals, and exports the full filter", async () => {
    const other = await db.user.create({
      data: { email: "other-history@example.test", passwordHash: "x" },
    });
    const cash = await db.account.create({ data: { userId, name: "Synthetic cash", type: "cash", currency: "ARS" } });
    await db.movement.createMany({
      data: Array.from({ length: 61 }, (_, i) => ({
        userId,
        type: "expense" as const,
        occurredAt: new Date("2026-09-02T12:00:00Z"),
        description: i === 60 ? "Synthetic VERDULERIA" : "Synthetic purchase",
        amountFrom: "10",
        accountFromId: cash.id,
        currencyFrom: "ARS" as const,
      })),
    });
    const excluded = await db.movement.create({
      data: {
        userId: other.id,
        type: "income",
        occurredAt: new Date(),
        description: "VERDULERIA",
        amountTo: "99",
        currencyTo: "USD",
      },
    });
    const all = await searchMovements(db, userId, {});
    expect(all.count).toBe(61);
    expect(all.rows).toHaveLength(50);
    expect(all.totals.find((row) => row.currency === "ARS")?.outgoing).toBe(
      "610",
    );
    expect(
      (await searchMovements(db, userId, { q: "verduleria" })).rows,
    ).toHaveLength(1);
    expect(
      (await searchMovements(db, userId, { q: "10,00", currency: "ARS" }))
        .count,
    ).toBe(61);
    expect((await exportMovements(db, userId, {})).count).toBe(61);
    expect((await exportMovements(db, userId, {})).csv).not.toContain(
      excluded.id,
    );
  });
  it("uses inclusive local dates and rejects invalid/reversed periods", async () => {
    await db.movement.create({
      data: {
        userId,
        type: "income",
        occurredAt: new Date("2026-09-03T02:30:00Z"),
        amountTo: "2",
        currencyTo: "USD",
      },
    });
    expect(
      (
        await searchMovements(db, userId, {
          start: "2026-09-02",
          end: "2026-09-02",
        })
      ).count,
    ).toBe(1);
    await expect(
      searchMovements(db, userId, { start: "2026-02-30" }),
    ).rejects.toThrow();
    await expect(
      searchMovements(db, userId, { start: "2026-09-03", end: "2026-09-02" }),
    ).rejects.toThrow();
  });
  it("escapes quoted text and spreadsheet formulas", () => {
    expect(csvCell('=HYPERLINK("synthetic")')).toBe(
      '"\'=HYPERLINK(""synthetic"")"',
    );
    expect(csvCell("-10.25")).toBe('"-10.25"');
    expect(csvCell("\t+CMD")).toContain("'");
  });
});
