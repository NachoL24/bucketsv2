import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { getOverview } from "../services/overview";

import { handleToolCall } from "./tools";

vi.mock("../services/overview", () => ({
  getOverview: vi.fn().mockResolvedValue({
    fxRateUsdArs: "1700", buckets: [],
    accounts: [{ id: "cash", name: "Cash", balance: "500000", currency: "ARS", type: "bank", paymentBucketId: null }],
    netWorth: { contactDebtByCurrency: [] },
  }),
}));

const id = "a0000000-0000-4000-8000-000000000001";
const toolsArgs = { protectedAccountIds: [], protectedBuckets: [], horizon: "2027-01-08",
  confirmations: [{ recoveryId: id, amount: "5000", receivedBy: "2027-01-07" }] };

function fixture(rows: { id: string; amount: string; currency: "ARS" }[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const contactOffsets = vi.fn().mockResolvedValue([]);
  const ledger = vi.fn().mockResolvedValue([]);
  const tx = { installment: { findMany: vi.fn().mockResolvedValue([]) }, recovery: { findMany },
    contactBudgetOffset: { findMany: contactOffsets }, contactLedgerEntry: { findMany: ledger } };
  const $transaction = vi.fn(async (callback) => callback(tx));
  return { db: { $transaction } as unknown as PrismaClient, findMany, $transaction, contactOffsets, ledger };
}

describe("MCP reimbursement projection", () => {
  it("only loads owned open recoveries and reports today's value separately", async () => {
    const { db, findMany } = fixture([{ id, amount: "8000", currency: "ARS" }]);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", toolsArgs, ["buckets:read"]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "owner", id: { in: [id] }, status: "open", movement: { is: { userId: "owner" } } },
    }));
    expect(result).toMatchObject({ today: { toAssignArs: "500000" }, projection: { toAssignArs: "505000" } });
  });

  it("keeps saved contact agreements in the current budget without loading saved card confirmations", async () => {
    const { db, findMany, contactOffsets, ledger } = fixture([{ id, amount: "8000", currency: "ARS" }]);
    const purchase = "selected-contact-purchase";
    vi.mocked(getOverview).mockResolvedValueOnce({
      fxRateUsdArs: "1700", buckets: [],
      accounts: [{ id: "cash", name: "Cash", balance: "500000", currency: "ARS", type: "bank", paymentBucketId: null }],
      netWorth: { contactDebtByCurrency: [{ currency: "ARS", amount: "100000" }] },
    } as unknown as Awaited<ReturnType<typeof getOverview>>);
    contactOffsets.mockResolvedValueOnce([{ id: "agreement", contactId: "contact", currency: "ARS", amount: "33720", payableMovementIds: [purchase] }]);
    ledger.mockResolvedValueOnce([
      { sequence: BigInt(1), amount: "140000", kind: "adjustment", sourceMovementId: null, sourceMovement: null, reversal: null, reversesEntryId: null },
      { sequence: BigInt(2), amount: "-100000", kind: "expense_debt", sourceMovementId: purchase,
        sourceMovement: { source: "mcp", type: "contact_expense", recoveries: [] }, reversal: null, reversesEntryId: null },
    ]);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", toolsArgs, ["buckets:read"]);
    expect(result).toMatchObject({ today: { toAssignArs: "433720" }, projection: { toAssignArs: "438720" } });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(contactOffsets).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", cancelledAt: null } }));
  });

  it("rejects offsets on the legacy tool before reading the budget", async () => {
    const { db, $transaction } = fixture([]);
    await expect(handleToolCall(db, "owner", "preview_budget_reimbursements", {
      ...toolsArgs, agreedContactOffset: { contactId: id, currency: "ARS", payableMovementIds: [id], amount: "10" },
    }, ["buckets:read"])).rejects.toThrow(/agreedContactOffset/);
    expect($transaction).not.toHaveBeenCalled();
  });

  it("rejects a missing owned recovery, excessive amount, or duplicate confirmation", async () => {
    const noRows = fixture([]);
    const small = fixture([{ id, amount: "1000", currency: "ARS" }]);
    for (const db of [noRows.db, small.db]) {
      await expect(handleToolCall(db, "owner", "preview_budget_reimbursements", toolsArgs, ["buckets:read"])).rejects.toThrow(/recupero/i);
    }
    await expect(handleToolCall(small.db, "owner", "preview_budget_reimbursements",
      { ...toolsArgs, confirmations: [...toolsArgs.confirmations, ...toolsArgs.confirmations] }, ["buckets:read"])).rejects.toThrow(/dos veces/i);
  });
});
