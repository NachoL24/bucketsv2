import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";

import { handleToolCall } from "./tools";

it("returns correctly converted history through get_bucket_detail", async () => {
  const periodStart = new Date("2026-11-01T00:00:00Z");
  const db = {
    bucket: { findFirst: vi.fn().mockResolvedValue({ id: "bucket", name: "Gustitos", currency: "USD" }) },
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ fxRateUsdArs: "1712" }) },
    bucketPeriod: {
      findMany: vi.fn().mockResolvedValue([
        { periodStart, allocated: "16.81", sourceCurrency: "USD", indicativeRate: null },
        { periodStart, allocated: "15408", sourceCurrency: "ARS", indicativeRate: "1712" },
      ]),
    },
    movement: { findMany: vi.fn().mockResolvedValue([]) },
    account: { findFirst: vi.fn().mockResolvedValue(null) },
    budgetMonthClose: { findMany: vi.fn().mockResolvedValue([]) },
    budgetReset: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const result = await handleToolCall(db as unknown as PrismaClient, "user", "get_bucket_detail", { id: "bucket" });
  expect(result).toMatchObject({
    currency: "USD",
    available: "25.81",
    history: [{ month: "2026-11-01", allocated: "25.81", available: "25.81" }],
  });
});

it("shows zero spending and no change to envelope availability for a fully reimbursable charge", async () => {
  const periodStart = new Date("2026-11-01T00:00:00Z");
  const db = {
    bucket: { findFirst: vi.fn().mockResolvedValue({ id: "bucket", name: "Gustitos", currency: "ARS" }) },
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ fxRateUsdArs: "1712" }) },
    bucketPeriod: { findMany: vi.fn().mockResolvedValue([{ periodStart, allocated: "1000", sourceCurrency: "ARS" }]) },
    movement: { findMany: vi.fn().mockResolvedValue([{
      id: "charge", type: "credit_expense", bucketId: "bucket", bucketToId: "payment",
      bucketDelta: null, bucketCoveredDelta: "0", reserveDelta: null, reserveCurrency: null,
      amountFrom: null, amountTo: "400", currencyTo: "ARS", bucket: { currency: "ARS" },
      occurredAt: new Date("2026-11-22T15:00:00Z"),
    }]) },
    account: { findFirst: vi.fn().mockResolvedValue(null) },
    budgetMonthClose: { findMany: vi.fn().mockResolvedValue([]) },
    budgetReset: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const result = await handleToolCall(db as unknown as PrismaClient, "user", "get_bucket_detail", { id: "bucket" }, ["buckets:read"]);
  expect(result).toMatchObject({
    available: "1000", firm: "1000",
    history: [{ month: "2026-11-01", spent: "0", available: "1000" }],
  });
});
