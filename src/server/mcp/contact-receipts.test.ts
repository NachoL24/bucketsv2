import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { confirmContactReceipt, contactReceiptInput, previewContactReceipt } from "../features/contact-settlements";
import { assertToolScope } from "./scopes";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const userId = id(1);
const input = contactReceiptInput.parse({
  contactId: id(2), accountId: id(3), currency: "ARS", amount: "100.25", reason: "Reintegro", clientMutationId: id(4),
});
function fixture() {
  const rows = [
    { id: id(5), currency: "ARS", kind: "expense_credit", amount: new Decimal("140.25") },
    { id: id(6), currency: "ARS", kind: "expense_debt", amount: new Decimal("-30") },
  ];
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    contact: { findFirst: vi.fn().mockResolvedValue({ id: input.contactId, name: "Contacto", ledgerEntries: rows }) },
    account: { findFirst: vi.fn().mockResolvedValue({ id: input.accountId, name: "Banco" }) },
    recovery: { findMany: vi.fn().mockResolvedValue([{
      id: id(7), movementId: id(8), amount: new Decimal("120.25"),
      movement: { type: "credit_expense", contactLedgerEntries: [rows[0]], accountToId: id(9) },
    }]) },
    contactSettlement: {
      findUnique: vi.fn().mockResolvedValue(null), create: vi.fn(),
      findFirstOrThrow: vi.fn().mockResolvedValue({ id: id(10), amount: new Decimal(input.amount),
        currency: input.currency, accountId: input.accountId, detail: {}, reversedAt: null }),
    },
  };
  const db = { ...tx, $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) } as unknown as PrismaClient;
  return { db, tx, rows };
}

describe("contact receipts MCP", () => {
  it("requires write scope only for confirmation", () => {
    expect(() => assertToolScope("preview_contact_receipt", ["buckets:read"])).not.toThrow();
    expect(() => assertToolScope("find_receipt_contact", ["buckets:read"])).not.toThrow();
    expect(() => assertToolScope("confirm_contact_receipt", ["buckets:read"])).toThrow();
  });
  it("previews exact net and offsets without creating a receipt", async () => {
    const { db, tx } = fixture();
    const result = await previewContactReceipt(db, userId, input);
    expect(result).toMatchObject({ netBefore: "110.25", netAfter: "10", reciprocalOffset: "30",
      maxAutomaticCardReserve: "90.25", cashWithoutLinkedRecovery: "10" });
    expect(tx.account.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId, currency: "ARS" }) }));
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });
  it("rejects a changed ledger even with unchanged totals", async () => {
    const { db, tx, rows } = fixture();
    const { previewToken } = await previewContactReceipt(db, userId, input);
    rows[1].id = id(11);
    await expect(confirmContactReceipt(db, userId, input, previewToken)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });
  it.each([
    { code: "P2034" },
    { code: "P2010", meta: { code: "40001" } },
    { code: "P2002", meta: { modelName: "ContactSettlement", target: ["user_id", "client_mutation_id"] } },
  ])("restarts the transaction on $code and returns the committed receipt", async (error) => {
    const { db, tx } = fixture();
    vi.mocked(db.$transaction).mockRejectedValueOnce(error);
    tx.contactSettlement.findUnique.mockResolvedValue({
      id: id(10), request: { ...input, direction: "receive", netMutual: true },
    });
    expect((await confirmContactReceipt(db, userId, input, "a".repeat(64))).id).toBe(id(10));
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });

  it("does not retry unrelated uniqueness errors and bounds serialization retries", async () => {
    const unrelated = fixture();
    const conflict = { code: "P2002", meta: { modelName: "Movement", target: ["user_id", "client_mutation_id"] } };
    vi.mocked(unrelated.db.$transaction).mockRejectedValue(conflict);
    await expect(confirmContactReceipt(unrelated.db, userId, input, "a".repeat(64))).rejects.toBe(conflict);
    expect(unrelated.db.$transaction).toHaveBeenCalledTimes(1);

    const busy = fixture();
    const serialization = { code: "P2034" };
    vi.mocked(busy.db.$transaction).mockRejectedValue(serialization);
    await expect(confirmContactReceipt(busy.db, userId, input, "a".repeat(64))).rejects.toBe(serialization);
    expect(busy.db.$transaction).toHaveBeenCalledTimes(3);
  });

  it("returns an identical retry without writing again", async () => {
    const { db, tx } = fixture();
    tx.contactSettlement.findUnique.mockResolvedValue({ id: id(10), request: { ...input, direction: "receive", netMutual: true } });
    const result = await confirmContactReceipt(db, userId, input, "a".repeat(64));
    expect(result.id).toBe(id(10));
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
    await expect(confirmContactReceipt(db, userId, { ...input, amount: "99" }, "a".repeat(64)))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });
});
