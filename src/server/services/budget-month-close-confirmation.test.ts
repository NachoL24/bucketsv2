import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { budgetMonthCloseRevision, persistBudgetMonthClose } from "./budget-month-close-confirmation";

const candidate = {
  currency: "ARS" as const, cutoff: new Date("2026-12-01T03:00:00Z"),
  blockers: [], stateFingerprint: "revision-1", snapshot: { offsets: [{ bucketId: "s", currency: "ARS", amount: "-10" }] },
};
const userId = "owner";
const month = "2026-11";
const choiceKey = "canonical-choice";
const input = {
  month, choiceKey, previewHash: budgetMonthCloseRevision(userId, month, choiceKey, candidate),
};
function fake() {
  let saved: { confirmedAt: Date } | null = null;
  const create = vi.fn(async ({ data }) => saved = { ...data, confirmedAt: new Date("2026-12-06T00:00Z") });
  const findUnique = vi.fn(async () => saved);
  const tx = { budgetMonthClose: { create, findUnique }, $executeRaw: vi.fn(async () => 1) };
  const run = vi.fn(async (callback) => callback(tx));
  return { db: { $transaction: run } as unknown as PrismaClient, run, create, findUnique };
}

describe("persist a confirmed close receipt", () => {
  it("scopes reads and writes to the user and repeats only the exact confirmation", async () => {
    const { db, run, create, findUnique } = fake();
    const evaluate = vi.fn().mockResolvedValue(candidate);
    const first = await persistBudgetMonthClose(db, userId, input, evaluate);
    const retry = await persistBudgetMonthClose(db, userId, input, evaluate);
    expect(first).toEqual(retry);
    expect(findUnique).toHaveBeenCalledWith({ where: { userId_month: { userId, month } } });
    expect(run).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(evaluate).toHaveBeenCalledTimes(1);
    await expect(persistBudgetMonthClose(db, userId, { ...input, choiceKey: "another" }, evaluate))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not save if the exact revision changed or the owner differs", async () => {
    const { db, create } = fake();
    await expect(persistBudgetMonthClose(db, userId, input, vi.fn().mockResolvedValue({ ...candidate, stateFingerprint: "revision-2" })))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(persistBudgetMonthClose(db, "different-owner", input, vi.fn().mockResolvedValue(candidate)))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(create).not.toHaveBeenCalled();
  });

  it("does not persist a blocked preview, even when given its exact revision", async () => {
    const { db, create } = fake();
    const blocked = { ...candidate, blockers: ["ambiguous coverage"] };
    const blockedInput = { ...input, previewHash: budgetMonthCloseRevision(userId, month, choiceKey, blocked) };
    await expect(persistBudgetMonthClose(db, userId, blockedInput, vi.fn().mockResolvedValue(blocked)))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(create).not.toHaveBeenCalled();
  });

  it("rechecks snapshot and token on a serialization retry", async () => {
    const { db, create, run } = fake();
    run.mockRejectedValueOnce({ code: "P2034" });
    run.mockRejectedValueOnce({ code: "P2010", meta: { code: "40001" } });
    await expect(persistBudgetMonthClose(db, userId, input, vi.fn().mockResolvedValue(candidate))).resolves.toEqual({
      month, currency: "ARS", cutoff: "2026-12-01T03:00:00.000Z", formatVersion: 1, confirmedAt: "2026-12-06T00:00:00.000Z",
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
