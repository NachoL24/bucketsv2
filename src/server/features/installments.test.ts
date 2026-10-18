import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createCreditCard } from "@/server/services/credit-cards";
import { accountBalanceFor } from "@/server/services/bucket-queries";
import {
  createSeries,
  listSeries,
  confirmInstallment,
  changeSeries,
  changeInstallmentDate,
} from "./installments";
import { searchMovements } from "./history";
let userId: string, cardId: string, bucketId: string;
beforeEach(async () => {
  await resetDb();
  userId = (
    await db.user.create({
      data: { email: "synthetic-installments@example.test", passwordHash: "x" },
    })
  ).id;
  cardId = (
    await createCreditCard(db, userId, {
      name: "Visa synthetic",
      currency: "ARS",
    })
  ).account.id;
  bucketId = (
    await db.bucket.create({
      data: { userId, name: "Compras", currency: "ARS" },
    })
  ).id;
});
describe("installment commitments", () => {
  it("projects exact totals/month-end dates without debt, and confirms once under concurrency", async () => {
    await createSeries(db, userId, {
      cardId,
      bucketId,
      description: "Synthetic purchase",
      total: "100",
      count: 3,
      firstDueDate: "2026-01-31",
    });
    const s = (await listSeries(db, userId)).series[0];
    expect(s.items.map((i) => i.dueDate)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ]);
    expect(s.items.map((i) => i.amount)).toEqual([
      "33.3333",
      "33.3333",
      "33.3334",
    ]);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("0");
    const results = await Promise.all([
      confirmInstallment(db, userId, { id: s.items[0].id }),
      confirmInstallment(db, userId, { id: s.items[0].id }),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(await db.movement.count({ where: { type: "credit_expense" } })).toBe(
      1,
    );
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("33.3333");
    expect(
      (await searchMovements(db, userId, { installments: true })).count,
    ).toBe(1);
  });
  it("audits date changes, advance and cancellation without deleting confirmed charges", async () => {
    await createSeries(db, userId, {
      cardId,
      bucketId,
      description: "Synthetic purchase",
      total: "90",
      count: 3,
      firstDueDate: "2026-09-01",
    });
    const s = (await listSeries(db, userId)).series[0];
    await confirmInstallment(db, userId, { id: s.items[0].id });
    await expect(
      changeInstallmentDate(db, userId, {
        id: s.items[0].id,
        dueDate: "2026-09-02",
        reason: "Synthetic correction",
      }),
    ).rejects.toThrow();
    await changeInstallmentDate(db, userId, {
      id: s.items[1].id,
      dueDate: "2026-10-02",
      reason: "Synthetic correction",
    });
    await changeSeries(db, userId, {
      id: s.id,
      dueDate: "2026-09-02",
      reason: "Synthetic advance",
    });
    await changeSeries(db, userId, {
      id: s.id,
      reason: "Synthetic cancellation",
    });
    expect((await listSeries(db, userId)).projection).toEqual([]);
    expect((await accountBalanceFor(db, cardId)).toString()).toBe("30");
    expect(await db.installmentEvent.count()).toBe(5);
    await expect(
      confirmInstallment(db, userId, { id: s.items[1].id }),
    ).rejects.toThrow("cancelada");
  });
  it("does not infer historical debt and refuses another user's card/movements", async () => {
    await createSeries(db, userId, {
      cardId,
      bucketId,
      description: "Already on quota 5",
      total: "900",
      count: 9,
      firstNumber: 5,
      firstDueDate: "2026-09-01",
    });
    const s = (await listSeries(db, userId)).series[0];
    expect(s.items).toHaveLength(5);
    expect(s.remaining).toBe("500");
    const other = (
      await db.user.create({
        data: { email: "other-installments@example.test", passwordHash: "x" },
      })
    ).id;
    await expect(
      createSeries(db, other, {
        cardId,
        bucketId,
        description: "Invalid",
        total: "10",
        count: 1,
        firstDueDate: "2026-09-01",
      }),
    ).rejects.toThrow();
    await expect(
      confirmInstallment(db, other, { id: s.items[0].id }),
    ).rejects.toThrow("no encontrada");
    expect(await db.movement.count()).toBe(0);
  });
});
