import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { readAgreedContactOffset, readAgreedContactOffsetSnapshot } from "./budget-contact-offset";
import { cancelContactBudgetOffset, confirmContactBudgetOffset, listContactBudgetOffsets, previewContactBudgetOffset, readSavedContactBudgetOffsets } from "./saved-contact-budget-offset";

vi.mock("./budget-contact-offset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./budget-contact-offset")>();
  return { ...actual, readAgreedContactOffset: vi.fn(), readAgreedContactOffsetSnapshot: vi.fn(actual.readAgreedContactOffsetSnapshot) };
});
const input = { contactId: "c", currency: "ARS" as const, payableMovementIds: ["b", "a"], amount: "100" };
const preview = {
  contactId: "c", currency: "ARS" as const, requested: "100", selectedPayables: "100",
  payableBefore: "100", released: "100", payableAfter: "0", creditAfter: "40",
};
function fixture() {
  const row = { ...input, payableMovementIds: ["a", "b"], id: "record", cancelledAt: null };
  const tx = { contactLedgerEntry: { findMany: vi.fn() }, contactBudgetOffset: {
    findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: "record" }), findMany: vi.fn().mockResolvedValue([row]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  } };
  const db = { ...tx, $transaction: vi.fn((callback) => callback(tx)) } as unknown as PrismaClient;
  vi.mocked(readAgreedContactOffset).mockResolvedValue(preview);
  vi.mocked(readAgreedContactOffsetSnapshot).mockReset().mockResolvedValue({ preview, historyFingerprint: "initial" });
  return { row, tx, db };
}

describe("saved contact budget offsets", () => {
  it("writes only canonical agreement metadata, and is idempotent even after cancellation", async () => {
    const { db, tx, row } = fixture();
    const view = await previewContactBudgetOffset(db, "owner", input);
    expect(view).toMatchObject({ canConfirm: true, released: "100" });
    await expect(confirmContactBudgetOffset(db, "owner", input, view.previewToken)).resolves.toEqual({ id: "record", cancelled: false });
    expect(tx.contactBudgetOffset.create).toHaveBeenCalledWith({ data: { userId: "owner", ...input,
      payableMovementIds: ["a", "b"], previewToken: view.previewToken }, select: { id: true } });
    tx.contactBudgetOffset.findUnique.mockResolvedValue({ ...row, cancelledAt: new Date() });
    await expect(confirmContactBudgetOffset(db, "owner", input, view.previewToken)).resolves.toEqual({ id: "record", cancelled: true });
    expect(tx.contactBudgetOffset.create).toHaveBeenCalledTimes(1);
  });

  it("rejects stale previews and active replacements", async () => {
    const { db, tx } = fixture();
    const view = await previewContactBudgetOffset(db, "owner", input);
    vi.mocked(readAgreedContactOffsetSnapshot).mockResolvedValueOnce({ preview: { ...preview, released: "50" }, historyFingerprint: "initial" });
    await expect(confirmContactBudgetOffset(db, "owner", input, view.previewToken)).rejects.toMatchObject({ code: "CONFLICT" });
    tx.contactBudgetOffset.findFirst.mockResolvedValue({ id: "other", cancelledAt: null });
    await expect(previewContactBudgetOffset(db, "owner", input)).resolves.toMatchObject({ canConfirm: false, activeAgreementId: "other" });
    expect(tx.contactBudgetOffset.create).not.toHaveBeenCalled();
  });

  it("recalculates active rows and excludes scenarios for the same contact/currency", async () => {
    const { db, tx, row } = fixture();
    tx.contactBudgetOffset.findMany.mockResolvedValue([row, { ...row, contactId: "second", id: "second" }]);
    vi.mocked(readAgreedContactOffset).mockRejectedValueOnce(new TRPCError({ code: "BAD_REQUEST" }));
    await expect(listContactBudgetOffsets(db, "owner")).resolves.toMatchObject([
      { id: "record", status: "unavailable", preview: null }, { id: "second", status: "active" },
    ]);
    await expect(db.$transaction((tx) => readSavedContactBudgetOffsets(tx, "owner", input)))
      .resolves.toMatchObject([{ id: "second", status: "active" }]);
    expect(tx.contactBudgetOffset.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", cancelledAt: null } }));
  });

  it("cancels by owner and won't expose foreign records", async () => {
    const { db, tx } = fixture();
    await expect(cancelContactBudgetOffset(db, "owner", "record")).resolves.toEqual({ id: "record", cancelled: true });
    expect(tx.contactBudgetOffset.updateMany).toHaveBeenCalledWith({
      where: { id: "record", userId: "owner", cancelledAt: null }, data: { cancelledAt: expect.any(Date) },
    });
    tx.contactBudgetOffset.updateMany.mockResolvedValue({ count: 0 });
    await expect(cancelContactBudgetOffset(db, "owner", "unknown")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

it("rejects a stale ledger even when every displayed total stays the same", async () => {
  const { db, tx } = fixture();
  const actual = await vi.importActual<typeof import("./budget-contact-offset")>("./budget-contact-offset");
  vi.mocked(readAgreedContactOffsetSnapshot).mockImplementation(actual.readAgreedContactOffsetSnapshot);
  const selection = { ...input, amount: "20", payableMovementIds: ["selected"] };
  const row = (sequence: number, amount: string, kind: string, sourceMovementId: string | null = null) => ({
    id: `row-${sequence}`, sequence: BigInt(sequence), amount, kind, sourceMovementId,
    reversesEntryId: null, reversal: null,
    sourceMovement: sourceMovementId ? { source: "mcp", type: "contact_expense", recoveries: [] } : null,
    userId: "owner", contactId: "c", currency: "ARS",
  });
  const rows = [row(1, "200", "adjustment"), row(2, "-50", "expense_debt", "older"), row(3, "-150", "expense_debt", "selected")];
  tx.contactLedgerEntry.findMany.mockImplementation(async ({ where }) => rows.filter((entry) =>
    entry.userId === where.userId && entry.contactId === where.contactId && entry.currency === where.currency));
  const { previewToken: oldToken, ...before } = await previewContactBudgetOffset(db, "owner", selection);
  rows.reverse();
  rows.push({ ...row(4, "25", "payment"), contactId: "other" }, { ...row(5, "25", "payment"), currency: "USD" });
  expect((await previewContactBudgetOffset(db, "owner", selection)).previewToken).toBe(oldToken);
  rows.push(row(6, "25", "payment"), row(7, "-25", "expense_debt", "new-unselected"));
  const { previewToken: newToken, ...after } = await previewContactBudgetOffset(db, "owner", selection);
  expect(before).toMatchObject({ selectedPayables: "150", payableBefore: "200", released: "20", payableAfter: "180", creditAfter: "180" });
  expect(after).toEqual(before);
  expect(newToken).not.toBe(oldToken);
  await expect(confirmContactBudgetOffset(db, "owner", selection, oldToken)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(tx.contactBudgetOffset.create).not.toHaveBeenCalled();
  await expect(confirmContactBudgetOffset(db, "owner", selection, newToken)).resolves.toEqual({ id: "record", cancelled: false });
});
