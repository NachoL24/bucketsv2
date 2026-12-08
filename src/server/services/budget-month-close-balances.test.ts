import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { money } from "@/lib/money";
import { applyBudgetMonthCloseOffsets, decodeBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";

const bucketId = "00000000-0000-4000-8000-000000000001";
const cutoff = new Date("2026-12-01T03:00:00Z");
const row = { formatVersion: 1, month: "2026-11", cutoff, snapshot: { offsets: [
  { bucketId, currency: "ARS", amount: "-15" },
  { bucketId, currency: "USD", amount: "0.1" },
] } };

describe("effective month-close slices", () => {
  it("adds native corrections without mutating the ledger effects", () => {
    const effects = { firm: money(17), reserves: { USD: money("-0.15") } };
    const after = applyBudgetMonthCloseOffsets(effects, "ARS", decodeBudgetMonthCloseOffsets(row));
    expect(after.firm.toFixed()).toBe("2");
    expect(after.reserves.USD.toFixed()).toBe("-0.05");
    expect(effects.firm.toFixed()).toBe("17");
    expect(effects.reserves.USD.toFixed()).toBe("-0.15");
  });

  it("loads only the user's rows effective by the requested instant", async () => {
    const findMany = vi.fn().mockResolvedValue([row]);
    const db = { budgetMonthClose: { findMany }, budgetReset: { findMany: vi.fn().mockResolvedValue([]) } } as unknown as PrismaClient;
    const offsets = await readBudgetMonthCloseOffsets(db, "owner", cutoff);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", cutoff: { lte: cutoff } } }));
    expect(offsets.get(bucketId)).toEqual(row.snapshot.offsets.map((offset) => ({ ...offset, cutoff, openingMonth: "2026-12-01", kind: "month_close", referenceRate: null })));
  });

  it("never silently drops an unsupported or duplicated correction", () => {
    expect(() => decodeBudgetMonthCloseOffsets({ ...row, formatVersion: 2 })).toThrow(/no es compatible/);
    expect(() => decodeBudgetMonthCloseOffsets({
      ...row, snapshot: { offsets: [row.snapshot.offsets[0], row.snapshot.offsets[0]] },
    })).toThrow(/no es compatible/);
  });
});
