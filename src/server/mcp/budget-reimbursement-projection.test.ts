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

const projectedReceiptArgs = { ...toolsArgs, confirmations: [{ ...toolsArgs.confirmations[0]!, amount: "100" }] };
const seededMovement = "original-shared-expense";
const entry = (contactId: string, amount: string, kind: string, sourceMovementId: string | null = null, currency: "ARS" | "USD" = "ARS") =>
  ({ contactId, contact: { name: contactId }, amount, kind, sourceMovementId, currency,
    reversal: null, reversesEntryId: null, sourceMovement: null });
const position = (contactId: string, grossPayable: string, grossCredit: string, netPayable: string, excludedCardCredit = "0") =>
  ({ contactId, name: contactId, currency: "ARS" as const, grossPayable, grossCredit,
    excludedCardCredit, nettableCredit: String(Number(grossCredit) - Number(excludedCardCredit)), netPayable });
function currentSnapshot(cash: string, contactBudgetByPerson: ReturnType<typeof position>[], cardDebt?: string) {
  vi.mocked(getOverview).mockResolvedValueOnce({
    fxRateUsdArs: "1700", buckets: [],
    accounts: [
      { id: "cash", name: "Cash", balance: cash, currency: "ARS", type: "bank", paymentBucketId: null },
      ...(cardDebt ? [{ id: "card", name: "Card", balance: cardDebt, currency: "ARS", type: "credit_card", paymentBucketId: null }] : []),
    ],
    netWorth: { contactBudgetByPerson, contactDebtByCurrency: [] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);
}

function fixture(rows: { id: string; amount: string; currency: "ARS"; movementId?: string }[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const contactOffsets = vi.fn().mockResolvedValue([]);
  const ledger = vi.fn().mockResolvedValue([]);
  const tx = { fixedBudgetFunding: { findMany: vi.fn().mockResolvedValue([]) }, installment: { findMany: vi.fn().mockResolvedValue([]) }, recovery: { findMany },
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

  it("subtracts the newly uncovered payable after simulating a receipt from the same person", async () => {
    const { db, ledger } = fixture([{ id, amount: "100", currency: "ARS", movementId: seededMovement }]);
    currentSnapshot("100", [position("person", "100", "100", "0")]);
    ledger.mockResolvedValueOnce([
      entry("person", "-100", "expense_debt"), entry("person", "100", "expense_credit", seededMovement),
    ]);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", projectedReceiptArgs, ["buckets:read"]);
    expect(result).toMatchObject({ today: { toAssignArs: "100" },
      projection: { confirmedReceiptsArs: "100", additionalContactReserveArs: "100", toAssignArs: "100" } });
    expect(ledger).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "owner" },
      select: expect.objectContaining({ sourceMovement: { select: expect.objectContaining({
        recoveries: { where: { userId: "owner", status: "open" }, select: { id: true, amount: true, currency: true } },
      }) } }),
    }));
  });

  it("accounts for the newly uncovered payable when collecting a netted card recovery", async () => {
    const { db, ledger } = fixture([{ id, amount: "100", currency: "ARS", movementId: seededMovement }]);
    currentSnapshot("200", [position("person", "60", "100", "0")], "100");
    ledger.mockResolvedValueOnce([
      entry("person", "-60", "expense_debt"),
      { ...entry("person", "100", "expense_credit", seededMovement), sourceMovement: {
        source: "mcp", type: "credit_expense", recoveries: [{ id, amount: "100", currency: "ARS" }],
      } },
    ]);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", {
      ...projectedReceiptArgs, confirmations: [{ ...projectedReceiptArgs.confirmations[0]!, amount: "50" }],
    }, ["buckets:read"]);
    expect(result).toMatchObject({ today: { toAssignArs: "100" },
      projection: { confirmedReceiptsArs: "50", additionalContactReserveArs: "10", toAssignArs: "140" } });
  });

  it("does not change contact holds for a truly unattributed legacy receipt", async () => {
    const { db, ledger } = fixture([{ id, amount: "100", currency: "ARS", movementId: "legacy" }]);
    currentSnapshot("100", [position("person", "20", "0", "20")]);
    ledger.mockResolvedValueOnce([entry("person", "-20", "expense_debt")]);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", projectedReceiptArgs, ["buckets:read"]);
    expect(result).toMatchObject({ today: { toAssignArs: "80" },
      projection: { additionalContactReserveArs: "0", toAssignArs: "180" } });
  });

  it.each([
    [entry("person-a", "100", "expense_credit", seededMovement), entry("person-b", "100", "expense_credit", seededMovement)],
    [entry("person", "100", "expense_credit", seededMovement, "USD")],
  ].map((rows) => ({ rows })))("withholds projected availability when ownership or currency is not unambiguous", async ({ rows }) => {
    const { db, ledger } = fixture([{ id, amount: "100", currency: "ARS", movementId: seededMovement }]);
    currentSnapshot("100", []);
    ledger.mockResolvedValueOnce(rows);
    const result = await handleToolCall(db, "owner", "preview_budget_reimbursements", projectedReceiptArgs, ["buckets:read"]);
    expect(result).toMatchObject({ today: { toAssignArs: "100" },
      projection: { additionalContactReserveArs: null, toAssignArs: null, planCoverageGapArs: null } });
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
