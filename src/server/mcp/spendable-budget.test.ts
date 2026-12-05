import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";

import { getOverview } from "../services/overview";
import { handleToolCall, toolDefinitions } from "./tools";

vi.mock("../services/overview", () => ({ getOverview: vi.fn() }));

it("registers the MCP tool with read scope and fetches one coherent user snapshot", async () => {
  const tool = "get_spendable_budget";
  expect(toolDefinitions.some((row) => row.name === tool)).toBe(true);
  const getInstallments = vi.fn().mockResolvedValue([]);
  const tx = { installment: { findMany: getInstallments }, recovery: { findMany: vi.fn().mockResolvedValue([]) } };
  const transaction = vi.fn(async (fn) => fn(tx));
  const db = { $transaction: transaction } as unknown as PrismaClient;
  vi.mocked(getOverview).mockResolvedValue({
    accounts: [], buckets: [], fxRateUsdArs: null,
    netWorth: { contactDebtByCurrency: [] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);

  const protection = { protectedAccountIds: [], protectedBuckets: [] };
  await expect(handleToolCall(db, "user-x", tool, protection, [])).rejects.toThrow(/buckets:read/);
  await expect(handleToolCall(db, "user-x", tool, {}, ["buckets:read"])).rejects.toThrow();
  expect(transaction).not.toHaveBeenCalled();
  await expect(handleToolCall(db, "user-x", tool, protection, ["buckets:read"])).resolves
    .toMatchObject({ totalSpendableArs: "0", toAssignArs: "0", buckets: [] });
  expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  expect(getOverview).toHaveBeenCalledWith(tx, "user-x");
  expect(getInstallments).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-x", status: "planned", movementId: null } }));
});

it("uses the saved statement and confirmation, and never adds a request override to it", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-04T14:00:00Z"));
    const id = "a0000000-0000-4000-8000-000000000001";
    const card = { id: "card", userId: "owner", type: "credit_card", currency: "ARS", archivedAt: null };
    const findMany = vi.fn()
      .mockResolvedValueOnce([{ id, status: "open", currency: "ARS", amount: "200000", confirmedAmount: "100000",
        confirmedAgainstAmount: "200000", confirmedReceivedBy: new Date("2027-01-07") }])
      .mockResolvedValueOnce([{ id, currency: "ARS", amount: "200000", movement: {
        id: "charge", type: "credit_expense", occurredAt: new Date("2026-11-30T14:00:00Z"), amountTo: "200000", currencyTo: "ARS",
        accountTo: card,
        cardStatementEntry: { kind: "charge", statement: { accountId: "card", closedOn: new Date("2026-12-30"), dueOn: new Date("2027-01-08") } },
      } }]);
    const tx = { installment: { findMany: vi.fn().mockResolvedValue([]) }, recovery: { findMany }, movement: { findMany: vi.fn().mockResolvedValue([]) } };
    const db = { $transaction: vi.fn(async (fn) => fn(tx)) } as unknown as PrismaClient;
    vi.mocked(getOverview).mockResolvedValue({
      accounts: [{ id: "cash", type: "bank", currency: "ARS", balance: "500000" },
        { id: "card", type: "credit_card", currency: "ARS", balance: "200000" }],
      buckets: [], fxRateUsdArs: "1700", netWorth: { contactDebtByCurrency: [] },
    } as unknown as Awaited<ReturnType<typeof getOverview>>);
    await expect(handleToolCall(db, "owner", "get_spendable_budget", {
      protectedAccountIds: [], protectedBuckets: [],
    }, ["buckets:read"])).resolves.toMatchObject({ toAssignArs: "400000", deductions: { confirmedCardCoverageArs: "100000" } });
    findMany.mockResolvedValueOnce([{ id, status: "open", currency: "ARS", amount: "200000", confirmedAmount: "100000",
      confirmedAgainstAmount: "200000", confirmedReceivedBy: new Date("2027-01-07") }]).mockResolvedValueOnce([{
      id, currency: "ARS", amount: "200000", movement: {
        id: "charge", type: "credit_expense", occurredAt: new Date("2026-11-30T14:00:00Z"), amountTo: "200000", currencyTo: "ARS",
        accountTo: card,
        cardStatementEntry: { kind: "charge", statement: { accountId: "card", closedOn: new Date("2026-12-30"), dueOn: new Date("2027-01-08") } },
      },
    }]);
    await expect(handleToolCall(db, "owner", "get_spendable_budget", {
      protectedAccountIds: [], protectedBuckets: [],
      confirmedCardReimbursements: [{ recoveryId: id, amount: "50000", receivedBy: "2027-01-07" }],
    }, ["buckets:read"])).resolves.toMatchObject({ toAssignArs: "350000", deductions: { confirmedCardCoverageArs: "50000" } });
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["2026-12-04T14:00:00Z", "2026-12-04T14:00:00Z", "50000", "350000"],
  ["2027-01-08T02:59:59Z", "2027-01-08T03:00:00Z", "50000", "350000"],
  ["2027-01-08T03:00:00Z", "2027-01-08T03:00:00Z", "0", "300000"],
])("shares saved coverage in both MCP reads captured at %s with reads at %s", async (asOf, readAt, coverage, toAssign) => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(asOf));
    const id = "a0000000-0000-4000-8000-000000000001";
    const card = { id: "card", userId: "owner", type: "credit_card", currency: "ARS", archivedAt: null };
    const saved = [{ id, status: "open", currency: "ARS", amount: "150000", confirmedAmount: "100000",
      confirmedAgainstAmount: "200000", confirmedReceivedBy: new Date("2027-01-07") }];
    const open = [{ id, currency: "ARS", amount: "150000", movement: {
      id: "charge", type: "credit_expense", occurredAt: new Date("2026-11-30T14:00:00Z"), amountTo: "200000", currencyTo: "ARS",
      accountTo: card,
      cardStatementEntry: { kind: "charge", statement: { accountId: "card", closedOn: new Date("2026-12-30"), dueOn: new Date("2027-01-08") } },
    } }];
    const tx = {
      user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ defaultCurrency: "ARS", timezone: "America/Argentina/Buenos_Aires" }) },
      installment: { findMany: vi.fn(async () => {
        // Both entry points already captured asOf; simulate midnight before reading saved confirmations.
        vi.setSystemTime(new Date(readAt));
        return [];
      }) },
      recovery: { findMany: vi.fn(async ({ select }) => select.movement ? open : saved) },
      movement: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const db = { $transaction: vi.fn(async (fn) => fn(tx)) } as unknown as PrismaClient;
    vi.mocked(getOverview).mockResolvedValue({
      accounts: [{ id: "cash", type: "bank", currency: "ARS", balance: "500000" },
        { ...card, balance: "200000" }],
      buckets: [], fxRateUsdArs: "1700", netWorth: { contactDebtByCurrency: [] },
    } as unknown as Awaited<ReturnType<typeof getOverview>>);
    const protection = { protectedAccountIds: [], protectedBuckets: [] };
    await expect(handleToolCall(db, "owner", "get_spendable_budget", protection, ["buckets:read"]))
      .resolves.toMatchObject({ toAssignArs: toAssign, deductions: { confirmedCardCoverageArs: coverage } });
    vi.setSystemTime(new Date(asOf));
    await expect(handleToolCall(db, "owner", "preview_budget_close", protection, ["buckets:read"]))
      .resolves.toMatchObject({ close: { toAssignBefore: toAssign, toAssignAfter: toAssign },
        carried: { postedCardDebt: "200000", confirmedCardCoverage: coverage } });
  } finally {
    vi.useRealTimers();
  }
});
