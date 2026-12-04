import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { cutoffCalendar, getBudgetCloseCutoff } from "./budget-close-cutoff";

describe("read-only local month cutoff guard", () => {
  it("splits November / December at midnight local, not midnight UTC", () => {
    const calendar = cutoffCalendar("America/Argentina/Buenos_Aires");
    expect(calendar.firstLocalInstant("2026-12").toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(calendar.monthOf(new Date("2026-12-01T02:59:59.999Z"))).toBe("2026-11");
    expect(calendar.monthOf(new Date("2026-12-01T03:00:00.000Z"))).toBe("2026-12");
  });

  it("refuses a split local month at the St. John's midnight rollback without reading the ledger", async () => {
    const timezone = "America/St_Johns";
    const calendar = cutoffCalendar(timezone);
    expect(calendar.monthOf(new Date("2009-11-01T02:30:00.000Z"))).toBe("2009-11");
    expect(calendar.monthOf(new Date("2009-11-01T02:31:00.000Z"))).toBe("2009-10");
    expect(calendar.monthOf(new Date("2009-11-01T03:30:00.000Z"))).toBe("2009-11");

    const count = vi.fn();
    const tx = {
      user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone }) },
      movement: { count },
    };
    const db = { $transaction: vi.fn((fn) => fn(tx)) } as unknown as PrismaClient;
    await expect(getBudgetCloseCutoff(db, "u", { month: "2009-10" }, new Date("2009-11-04T12:00Z")))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/único corte/) });
    expect(count).not.toHaveBeenCalled();
  });

  it("preserves existing December activity and distinguishes November backfills from edits", async () => {
    const cutoff = new Date("2026-12-01T03:00:00.000Z");
    const close = new Date("2026-11-28T15:00:00Z");
    const rows = [
      { userId: "u", occurredAt: new Date(+cutoff - 1), createdAt: close, updatedAt: close },
      { userId: "u", occurredAt: new Date(+cutoff - 2), createdAt: cutoff, updatedAt: cutoff },
      { userId: "u", occurredAt: new Date(+cutoff - 3), createdAt: close, updatedAt: cutoff },
      { userId: "u", occurredAt: cutoff, createdAt: cutoff, updatedAt: cutoff },
      { userId: "someone-else", occurredAt: cutoff, createdAt: cutoff, updatedAt: cutoff },
    ];
    const before = structuredClone(rows);
    const tx = {
      user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: "America/Argentina/Buenos_Aires" }) },
      movement: { count: vi.fn(async ({ where }) => rows.filter((row) => where.userId === row.userId &&
        (["occurredAt", "createdAt", "updatedAt"] as const).every((key) => {
          const test = where[key];
          return !test || ((!test.gte || row[key] >= test.gte) && (!test.lt || row[key] < test.lt) && (!test.lte || row[key] <= test.lte));
        })).length) },
      budgetCloseDraft: { findUnique: vi.fn().mockResolvedValue({ updatedAt: cutoff, revision: 1 }) },
    };
    const db = { $transaction: vi.fn((fn) => fn(tx)) } as unknown as PrismaClient;
    const result = await getBudgetCloseCutoff(db, "u", { month: "2026-11" }, new Date("2026-12-04T12:00Z"));
    expect(result.activity).toEqual({
      closedMonth: 3, closedMonthEnteredAfterCutoff: 1, closedMonthEditedAfterCutoff: 1, nextMonthKeptSeparate: 1,
    });
    expect(result).toMatchObject({
      draft: { revision: 1, isHistoricalSnapshot: false },
      outcome: { canApply: false, historicalAmountsAvailable: false, ordinaryEnvelopeOpeningTarget: "0" },
    });
    expect(rows).toEqual(before);
    await expect(getBudgetCloseCutoff(db, "u", { month: "2026-12" }, new Date("2026-12-04T12:00Z")))
      .rejects.toThrow(/ya haya terminado/);
  });
});
