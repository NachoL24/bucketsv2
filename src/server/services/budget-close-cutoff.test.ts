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

  it("supports UTC and refuses Buenos Aires outside the reviewed fixed-offset interval", () => {
    expect(cutoffCalendar("UTC").firstLocalInstant("2026-12").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(cutoffCalendar("Etc/UTC").firstLocalInstant("2026-12").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const art = cutoffCalendar("America/Argentina/Buenos_Aires");
    expect(art.firstLocalInstant("2010-01").toISOString()).toBe("2010-01-01T03:00:00.000Z");
    expect(art.firstLocalInstant("2028-01").toISOString()).toBe("2028-01-01T03:00:00.000Z");
    expect(() => art.firstLocalInstant("2009-11")).toThrow(/intervalo histórico/);
    expect(() => art.firstLocalInstant("2028-02")).toThrow(/intervalo histórico/);
  });

  it("refuses unsupported zones including the St. John's midnight rollback without reading the ledger", async () => {
    const timezone = "America/St_Johns";
    // November briefly started at 02:30Z, fell back into October at
    // 02:31Z, and did not start again until 03:30Z.
    const month = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, month: "2-digit" });
    expect(month.format(new Date("2009-11-01T02:30:00.000Z"))).toBe("11");
    expect(month.format(new Date("2009-11-01T02:31:00.000Z"))).toBe("10");
    expect(month.format(new Date("2009-11-01T03:30:00.000Z"))).toBe("11");
    const count = vi.fn();
    const tx = {
      user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone }) },
      movement: { count },
    };
    const db = { $transaction: vi.fn((fn) => fn(tx)) } as unknown as PrismaClient;
    await expect(getBudgetCloseCutoff(db, "u", { month: "2009-10" }, new Date("2009-11-04T12:00Z")))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/no está habilitado/) });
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

it("reconstructs native balances across the local boundary without consuming next-month activity", async () => {
  const cutoff = new Date("2026-12-01T03:00:00.000Z");
  const asOf = new Date("2026-12-05T15:00:00.000Z");
  const initial = new Date("2026-10-31T15:00:00.000Z");
  const lastNovember = new Date(+cutoff - 1);
  const base = {
    type: "expense", source: "mcp", bucket: null, accountFromId: null, accountToId: null,
    amountFrom: null, amountTo: null, currencyTo: null, bucketId: null, bucketFromId: null,
    bucketToId: null, bucketDelta: null, bucketCoveredDelta: null, reserveDelta: null, reserveCurrency: null, fxRate: null,
  };
  const movements = [
    { ...base, type: "income", occurredAt: initial, accountToId: "bank", amountTo: "1000" },
    { ...base, type: "credit_expense", occurredAt: lastNovember, accountToId: "visa", amountTo: "160", currencyTo: "ARS",
      bucketId: "super", bucketDelta: "-100", bucketCoveredDelta: "0", bucket: { currency: "ARS" } },
    { ...base, type: "contact_expense", occurredAt: lastNovember, createdAt: cutoff, bucketId: "super", bucketDelta: "-40" },
    { ...base, type: "credit_payment", occurredAt: cutoff, accountFromId: "bank", accountToId: "visa", amountFrom: "90", amountTo: "90",
      currencyTo: "ARS", cardStatementEntry: { kind: "payment", amountApplied: "75", statement: {
        id: "nov-statement", accountId: "visa", closedOn: new Date("2026-11-26"), dueOn: new Date("2026-12-03"),
      } } },
    { ...base, occurredAt: cutoff, accountFromId: "bank", amountFrom: "50", bucketId: "super", bucketDelta: "-50" },
    { ...base, occurredAt: new Date(+asOf + 1), accountFromId: "bank", amountFrom: "888", bucketId: "super", bucketDelta: "-888" },
  ];
  const findMany = vi.fn().mockResolvedValue(movements);
  const periods = vi.fn().mockResolvedValue([
    { bucketId: "super", periodStart: new Date("2026-10-01"), sourceCurrency: "ARS", allocated: "50" },
    { bucketId: "super", periodStart: new Date("2026-11-01"), sourceCurrency: "USD", allocated: "10" },
    { bucketId: "super", periodStart: new Date("2026-12-01"), sourceCurrency: "ARS", allocated: "70" },
    { bucketId: "super", periodStart: new Date("2026-12-01"), sourceCurrency: "USD", allocated: "2.05" },
  ]);
  const tx = {
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: "America/Argentina/Buenos_Aires" }) },
    movement: { count: vi.fn().mockResolvedValue(0), findMany },
    bucketPeriod: { findMany: periods },
    budgetMonthClose: { findMany: vi.fn().mockResolvedValue([]) },
    budgetReset: { findMany: vi.fn().mockResolvedValue([]) },
    budgetCloseDraft: { findUnique: vi.fn().mockResolvedValue(null) },
    account: { findMany: vi.fn().mockResolvedValue([
      { id: "bank", name: "Bank", currency: "ARS", type: "bank", paymentBucketId: null, createdAt: initial },
      { id: "visa", name: "Visa", currency: "ARS", type: "credit_card", paymentBucketId: "pay", createdAt: initial },
    ]) },
    bucket: { findMany: vi.fn().mockResolvedValue([
      { id: "super", name: "Super", currency: "ARS" }, { id: "pay", name: "Payment", currency: "ARS" },
    ]) },
  };
  const db = { $transaction: vi.fn((fn) => fn(tx)) } as unknown as PrismaClient;
  await expect(getBudgetCloseCutoff(db, "u", { month: "2026-11" }, asOf)).resolves.not.toHaveProperty("reconstruction");
  expect(findMany).not.toHaveBeenCalled();
  const result = await getBudgetCloseCutoff(db, "u", { month: "2026-11", reconstruct: true }, asOf);
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { userId: "u", occurredAt: { lt: new Date("2027-01-01T03:00:00.000Z"), lte: asOf } },
  }));
  expect(periods).toHaveBeenCalledWith(expect.objectContaining({
    where: { bucket: { userId: "u" }, periodStart: { lte: new Date("2026-12-01") } },
  }));
  expect(result).toMatchObject({
    outcome: { historicalAmountsAvailable: false, canApply: false },
    cashEvidence: { allCashAnchorsMatch: false, accounts: [
      { accountId: "bank", currency: "ARS", opening: "missing", closing: "missing" },
    ] },
    reconstruction: {
      reconciled: false, canApply: false,
      accounts: [
        { id: "bank", openingLedger: "1000", closingLedger: "1000", followingMonthLedgerDelta: "-140" },
        { id: "visa", openingLedger: "0", closingLedger: "160", followingMonthLedgerDelta: "-90" },
      ],
      cardActivity: [{
        id: "visa", currency: "ARS",
        statements: [{ id: "nov-statement", position: "closed_by_cutoff", closedOn: "2026-11-26", dueOn: "2026-12-03",
          closingMonth: { charges: "0", payments: "0" }, followingMonth: { charges: "0", payments: "75" } }],
        unlinked: { closingMonth: { charges: "160", payments: "0" }, followingMonth: { charges: "0", payments: "15" } },
      }],
      envelopes: [
        { id: "super", paymentEnvelope: false, openingLedger: { firm: "50", reserves: {} },
          closingLedger: { firm: "-90", reserves: { USD: "10" } },
          followingMonthMovementDelta: { firm: "-50", reserves: {} },
          followingMonthAllocations: { firm: "70", reserves: { USD: "2.05" } },
          followingMonthWithAllocations: { firm: "20", reserves: { USD: "2.05" } } },
        { id: "pay", paymentEnvelope: true },
      ],
    },
  });
  findMany.mockResolvedValueOnce(Array(20_001).fill(movements[0]));
  await expect(getBudgetCloseCutoff(db, "u", { month: "2026-11", reconstruct: true }, asOf))
    .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
});
