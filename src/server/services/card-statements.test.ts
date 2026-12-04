import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { saveCardCycle, saveCardCycleInput } from "./card-statements";

const cardId = "a0000000-0000-4000-8000-000000000001";
const movementId = "a0000000-0000-4000-8000-000000000002";
const statement = { id: "statement", closedOn: new Date("2026-11-26"), dueOn: new Date("2026-12-03") };
const args = { mode: "statement" as const, cardId, closedOn: "2026-11-26", dueOn: "2026-12-03",
  entries: [{ kind: "payment" as const, movementId, amountApplied: "100" }] };
const payment = { id: movementId, type: "credit_payment", occurredAt: new Date("2026-12-03T15:00:00Z"),
  amountTo: "100", cardStatementEntry: null };
function fixture(movements: unknown[], ownsCard = true) {
  const tx = {
    account: { findFirst: vi.fn().mockResolvedValue(ownsCard ? { id: cardId, currency: "ARS" } : null) },
    movement: { findMany: vi.fn().mockResolvedValue(movements) },
    cardStatement: { upsert: vi.fn().mockResolvedValue(statement) },
    cardStatementEntry: { upsert: vi.fn() },
  };
  return { db: { $transaction: vi.fn((fn) => fn(tx)) } as unknown as PrismaClient, tx };
}

describe("saved card statement dates and links", () => {
  it("links an existing payment without writing any movement", async () => {
    const { db, tx } = fixture([payment]);
    expect(await saveCardCycle(db, "owner", args)).toMatchObject({ ledgerChanged: false, statement: {
      closedOn: "2026-11-26", dueOn: "2026-12-03",
    } });
    expect(tx.movement.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: [movementId] }, userId: "owner", accountToId: cardId, currencyTo: "ARS" },
    }));
    expect(tx.cardStatementEntry.upsert).toHaveBeenCalledOnce();
  });
  it("rejects foreign cards, missing movements, overpayments, and moves between cycles", async () => {
    await expect(saveCardCycle(fixture([], false).db, "owner", args)).rejects.toThrow(/no encontrada/);
    await expect(saveCardCycle(fixture([]).db, "owner", args)).rejects.toThrow(/no encontrado/);
    await expect(saveCardCycle(fixture([{ ...payment, amountTo: "50" }]).db, "owner", args)).rejects.toThrow(/importe/);
    await expect(saveCardCycle(fixture([{ ...payment, cardStatementEntry: { statementId: "another" } }]).db, "owner", args))
      .rejects.toThrow(/otro resumen/);
  });
  it("rejects a charge after the statement closed and malformed calendar dates", async () => {
    await expect(saveCardCycle(fixture([{ ...payment, type: "credit_expense" }]).db, "owner", {
      ...args, entries: [{ kind: "charge", movementId }],
    })).rejects.toThrow(/antes de la compra/);
    expect(saveCardCycleInput.safeParse({ ...args, closedOn: "2026-02-30" }).success).toBe(false);
  });
});
