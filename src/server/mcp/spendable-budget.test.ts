import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";

import { budgetClosePreviewInput } from "../features/budget-close-contracts";
import { budgetClosePreviewToolDefinition } from "./budget-close-preview";
import { spendableBudgetInput, spendableBudgetToolDefinition } from "./spendable-budget";
import { getOverview } from "../services/overview";
import { handleToolCall, toolDefinitions } from "./tools";

vi.mock("../services/overview", () => ({ getOverview: vi.fn() }));

it("registers the MCP tool with read scope and fetches one coherent user snapshot", async () => {
  const tool = "get_spendable_budget";
  expect(toolDefinitions.some((row) => row.name === tool)).toBe(true);
  const getInstallments = vi.fn().mockResolvedValue([]);
  const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) }, contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([]) }, installment: { findMany: getInstallments }, recovery: { findMany: vi.fn().mockResolvedValue([]) } };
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
  expect(getOverview).toHaveBeenCalledWith(tx, "user-x", { asOf: expect.any(Date) });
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
    const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) }, contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([]) }, installment: { findMany: vi.fn().mockResolvedValue([]) }, recovery: { findMany }, movement: { findMany: vi.fn().mockResolvedValue([]) } };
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
    const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) }, contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([]) },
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

it("previews only the three explicitly matched contact-paid purchases in both budget reads", async () => {
  const contactId = "a0000000-0000-4000-8000-000000000001";
  const payableMovementIds = [
    "b0000000-0000-4000-8000-000000000001",
    "b0000000-0000-4000-8000-000000000002",
    "b0000000-0000-4000-8000-000000000003",
  ];
  const findEntries = vi.fn().mockResolvedValue([
    { sequence: BigInt(0), kind: "adjustment", amount: "296068.91", sourceMovementId: null, sourceMovement: null, reversal: null },
    { sequence: BigInt(1), kind: "expense_debt", amount: "-220655.55", sourceMovementId: "older", sourceMovement: null, reversal: null },
    ...["-18000", "-3720", "-12000"].map((amount, i) => ({
      sequence: BigInt(i + 2), kind: "expense_debt", amount, sourceMovementId: payableMovementIds[i], reversal: null,
      sourceMovement: { source: "mcp", type: "contact_expense", recoveries: [] },
    })),
  ]);
  const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) }, contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ defaultCurrency: "ARS", timezone: "America/Argentina/Buenos_Aires" }) },
    installment: { findMany: vi.fn().mockResolvedValue([]) },
    recovery: { findMany: vi.fn().mockResolvedValue([]) },
    contactLedgerEntry: { findMany: findEntries },
  };
  const db = { $transaction: vi.fn(async (fn) => fn(tx)) } as unknown as PrismaClient;
  vi.mocked(getOverview).mockResolvedValue({
    accounts: [{ id: "cash", type: "bank", currency: "ARS", balance: "500000" },
      { id: "card", type: "credit_card", currency: "ARS", balance: "10000" }],
    buckets: [{ id: "cleo", name: "Cleo", currency: "ARS", available: "3058.63", firm: "3058.63", reserves: {} }],
    fxRateUsdArs: "1745",
    netWorth: { contactDebtByCurrency: [{ currency: "ARS", amount: "254375.55" }] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);
  const protection = { protectedAccountIds: [], protectedBuckets: [] };
  await expect(handleToolCall(db, "owner", "get_spendable_budget", protection, ["buckets:read"]))
    .resolves.toMatchObject({ toAssignArs: "232565.82", deductions: { contactPayablesArs: "254375.55" } });
  expect(findEntries).not.toHaveBeenCalled();
  const args = { ...protection, agreedContactOffset: { contactId, currency: "ARS", payableMovementIds, amount: "33720" } };
  await expect(handleToolCall(db, "owner", "get_spendable_budget", args, ["buckets:read"]))
    .resolves.toMatchObject({
      toAssignArs: "266285.82",
      buckets: [{ id: "cleo", nativeAvailable: "3058.63" }],
      deductions: { postedCardDebtArs: "10000", contactPayablesArs: "220655.55", contactOffsetReleaseArs: "33720" },
      contactOffset: { released: "33720", payableAfter: "220655.55", creditAfter: "262348.91" },
    });
  await expect(handleToolCall(db, "owner", "preview_budget_close", args, ["buckets:read"]))
    .resolves.toMatchObject({
      close: { toAssignBefore: "266285.82" },
      carried: { postedCardDebt: "10000", contactPayables: "220655.55", contactOffsetRelease: "33720" },
      contactOffset: { released: "33720", payableAfter: "220655.55", creditAfter: "262348.91" },
    });
  expect(findEntries).toHaveBeenCalledTimes(2);
  expect(findEntries).toHaveBeenCalledWith(expect.objectContaining({
    where: { userId: "owner", contactId, currency: "ARS", contact: { archivedAt: null } },
  }));
});

it.each([
  ["0", false], ["000.0000", false], ["0.0000", false],
  ["0.0001", true], ["00.0100", true], ["0001", true],
  ["99999999999999.9999", true], ["100000000000000", false],
  ["0.00001", false], ["-1", false], ["1e2", false], [" 1", false],
])("matches both advertised contact offset schemas for %s", (amount, valid) => {
  const id = "a0000000-0000-4000-8000-000000000001";
  const args = { protectedAccountIds: [], protectedBuckets: [],
    agreedContactOffset: { contactId: id, currency: "ARS", payableMovementIds: [id], amount } };
  for (const definition of [spendableBudgetToolDefinition, budgetClosePreviewToolDefinition]) {
    const { pattern } = definition.inputSchema.properties.agreedContactOffset.properties.amount;
    expect(new RegExp(pattern).test(amount)).toBe(valid);
  }
  expect(spendableBudgetInput.safeParse(args).success).toBe(valid);
  expect(budgetClosePreviewInput.safeParse(args).success).toBe(valid);
});

it("uses a saved agreement in both previews and does not stack a same-contact scenario", async () => {
  const contactId = "a0000000-0000-4000-8000-000000000001";
  const payable = "b0000000-0000-4000-8000-000000000001";
  const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ defaultCurrency: "ARS", timezone: "America/Argentina/Buenos_Aires" }) },
    installment: { findMany: vi.fn().mockResolvedValue([]) },
    recovery: { findMany: vi.fn().mockResolvedValue([]) },
    contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([{ id: "saved", contactId, currency: "ARS", amount: "90", payableMovementIds: [payable] }]) },
    contactLedgerEntry: { findMany: vi.fn().mockResolvedValue([
      { sequence: BigInt(1), kind: "adjustment", amount: "900", sourceMovementId: null, sourceMovement: null },
      { sequence: BigInt(2), kind: "expense_debt", amount: "-300", sourceMovementId: payable,
        sourceMovement: { source: "mcp", type: "contact_expense", recoveries: [] } },
    ]) },
  };
  const db = { $transaction: vi.fn(async (fn) => fn(tx)) } as unknown as PrismaClient;
  vi.mocked(getOverview).mockResolvedValue({
    accounts: [{ id: "cash", type: "bank", currency: "ARS", balance: "1000" }],
    buckets: [], fxRateUsdArs: "1745", netWorth: { contactDebtByCurrency: [{ currency: "ARS", amount: "300" }] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);
  const protection = { protectedAccountIds: [], protectedBuckets: [] };
  await expect(handleToolCall(db, "owner", "get_spendable_budget", protection, ["buckets:read"]))
    .resolves.toMatchObject({ toAssignArs: "790", savedContactOffsets: [{ id: "saved", status: "active" }] });
  await expect(handleToolCall(db, "owner", "preview_budget_close", protection, ["buckets:read"]))
    .resolves.toMatchObject({ close: { toAssignBefore: "790" }, savedContactOffsets: [{ id: "saved", status: "active" }] });
  const scenario = { ...protection, agreedContactOffset: { contactId, currency: "ARS", amount: "40", payableMovementIds: [payable] } };
  await expect(handleToolCall(db, "owner", "get_spendable_budget", scenario, ["buckets:read"]))
    .resolves.toMatchObject({ toAssignArs: "740", savedContactOffsets: [] });
});

it("previews fixed ARS funding through MCP without writing balances or moving cash", async () => {
  const tool = "preview_fixed_budget_funding";
  const bucketId = "a0000000-0000-4000-8000-000000000001";
  const args = { protectedAccountIds: [], protectedBuckets: [], allocations: [{ bucketId, amountArs: "250000" }] };
  const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) },
    contactBudgetOffset: { findMany: vi.fn().mockResolvedValue([]) },
    installment: { findMany: vi.fn().mockResolvedValue([]) },
    recovery: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const transaction = vi.fn(async (fn) => fn(tx));
  const db = { $transaction: transaction } as unknown as PrismaClient;
  vi.mocked(getOverview).mockResolvedValue({
    accounts: [{ id: "usd", type: "wallet", currency: "USD", balance: "1000" }],
    buckets: [{ id: bucketId, name: "Trip", currency: "ARS", firm: "0", available: "0", reserves: {}, isPaymentBucket: false }],
    fxRateUsdArs: "1700", netWorth: { contactDebtByCurrency: [] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);

  expect(toolDefinitions.some((row) => row.name === tool)).toBe(true);
  await expect(handleToolCall(db, "owner", tool, args, [])).rejects.toThrow(/buckets:read/);
  await expect(handleToolCall(db, "owner", tool, { ...args, sourceCurrency: "USD" }, ["buckets:read"])).rejects.toThrow();
  expect(transaction).not.toHaveBeenCalled();
  await expect(handleToolCall(db, "owner", tool, args, ["buckets:read"])).resolves.toMatchObject({
    currency: "ARS", canApply: true, toAssignBeforeArs: "1700000", toAssignAfterArs: "1450000",
    buckets: [{ bucketId, amountArs: "250000", plannedAfterArs: "250000" }],
  });
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
});
