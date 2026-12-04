import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { listReimbursementConfirmations, readSavedReimbursementConfirmations, saveReimbursementConfirmation,
  saveReimbursementConfirmationInput, uncollectedConfirmedAmount } from "./reimbursement-confirmations";

const id = "a0000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-04T14:00:00Z");
const input = { mode: "confirm" as const, recoveryId: id, amount: "75.25", receivedBy: "2027-01-07" };
const charge = { amount: "100", currency: "ARS", movement: {
  type: "credit_expense", currencyTo: "ARS", accountTo: { userId: "owner", archivedAt: null, type: "credit_card", currency: "ARS" },
} };
function fixture(row: unknown, count = 1) {
  const recovery = { findFirst: vi.fn().mockResolvedValue(row), updateMany: vi.fn().mockResolvedValue({ count }),
    findMany: vi.fn().mockResolvedValue([]) };
  const db = { $transaction: vi.fn(async (fn) => fn({ recovery })), recovery } as unknown as PrismaClient;
  return { db, recovery };
}

describe("stored reimbursement confirmation", () => {
  it("saves only metadata against the owned current open amount, without settling the recovery", async () => {
    const { db, recovery } = fixture(charge);
    await expect(saveReimbursementConfirmation(db, "owner", input, now)).resolves.toMatchObject({
      confirmed: true, amount: "75.25", currency: "ARS", ledgerChanged: false,
    });
    expect(recovery.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      id, userId: "owner", movement: { is: { userId: "owner" } }, status: "open",
    } }));
    expect(recovery.updateMany).toHaveBeenCalledWith({
      where: { id, userId: "owner", movement: { is: { userId: "owner" } }, status: "open", amount: "100" },
      data: { confirmedAmount: "75.25", confirmedAgainstAmount: "100", confirmedReceivedBy: new Date("2027-01-07") },
    });
  });
  it("rejects foreign, settled or stale rows, excessive amounts, bad dates and noncard charges", async () => {
    await expect(saveReimbursementConfirmation(fixture(null).db, "owner", input, now)).rejects.toThrow(/no encontrado/);
    await expect(saveReimbursementConfirmation(fixture(charge, 0).db, "owner", input, now)).rejects.toThrow(/Cambió/);
    await expect(saveReimbursementConfirmation(fixture(charge).db, "owner", { ...input, amount: "101" }, now)).rejects.toThrow(/supera/);
    await expect(saveReimbursementConfirmation(fixture(charge).db, "owner", { ...input, receivedBy: "2026-12-03" }, now)).rejects.toThrow(/ya pasó/);
    await expect(saveReimbursementConfirmation(fixture({ ...charge, movement: { ...charge.movement, type: "expense" } }).db, "owner", input, now))
      .rejects.toThrow(/no corresponde/);
    expect(saveReimbursementConfirmationInput.safeParse({ ...input, receivedBy: "2027-02-30" }).success).toBe(false);
  });
  it("allows clearing metadata without cancelling the underlying recovery", async () => {
    const { db, recovery } = fixture(charge);
    await expect(saveReimbursementConfirmation(db, "owner", { mode: "clear", recoveryId: id }, now)).resolves.toMatchObject({
      confirmed: false, ledgerChanged: false,
    });
    expect(recovery.updateMany).toHaveBeenCalledWith({
      where: { id, userId: "owner", movement: { is: { userId: "owner" } } },
      data: { confirmedAmount: null, confirmedAgainstAmount: null, confirmedReceivedBy: null },
    });
  });
  it("reduces the confirmed portion first after a collection and reports expired and settled confirmations", async () => {
    const { db, recovery } = fixture(charge);
    expect(uncollectedConfirmedAmount("75.25", "100", "60").toString()).toBe("35.25");
    expect(uncollectedConfirmedAmount("75.25", "100", "20").toString()).toBe("0");
    expect(uncollectedConfirmedAmount("75.25", "100", "110").toString()).toBe("0");
    const stored = { id, currency: "ARS", status: "open", amount: "60", confirmedAmount: "75.25",
      confirmedAgainstAmount: "100", confirmedReceivedBy: new Date("2027-01-07") };
    recovery.findMany.mockResolvedValueOnce([stored, { ...stored, id: "expired", confirmedReceivedBy: new Date("2026-12-03") }]);
    const out = await readSavedReimbursementConfirmations(db, "owner", true, now);
    expect(out).toMatchObject([{ remainingConfirmedAmount: "35.25", status: "confirmed" }, { status: "expired" }]);
    expect(recovery.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
      userId: "owner", movement: { is: { userId: "owner" } }, confirmedAmount: { not: null }, status: "open",
    } }));
    recovery.findMany.mockResolvedValueOnce([{ ...stored, status: "settled" }]);
    await expect(listReimbursementConfirmations(db, "owner")).resolves.toMatchObject([{ remainingConfirmedAmount: "0", status: "settled" }]);
  });
});
