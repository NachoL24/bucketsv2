import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { readAgreedContactOffset } from "./budget-contact-offset";
import { cancelContactBudgetOffset, confirmContactBudgetOffset, listContactBudgetOffsets, previewContactBudgetOffset, readSavedContactBudgetOffsets } from "./saved-contact-budget-offset";

vi.mock("./budget-contact-offset", () => ({ readAgreedContactOffset: vi.fn() }));
const input = { contactId: "c", currency: "ARS" as const, payableMovementIds: ["b", "a"], amount: "100" };
const preview = {
  contactId: "c", currency: "ARS" as const, requested: "100", selectedPayables: "100",
  payableBefore: "100", released: "100", payableAfter: "0", creditAfter: "40",
};
function fixture() {
  const row = { ...input, payableMovementIds: ["a", "b"], id: "record", cancelledAt: null };
  const tx = { contactBudgetOffset: {
    findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: "record" }), findMany: vi.fn().mockResolvedValue([row]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  } };
  const db = { ...tx, $transaction: vi.fn((callback) => callback(tx)) } as unknown as PrismaClient;
  vi.mocked(readAgreedContactOffset).mockResolvedValue(preview);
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
    vi.mocked(readAgreedContactOffset).mockResolvedValueOnce({ ...preview, released: "50" });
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
