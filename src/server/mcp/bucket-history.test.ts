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
  };
  const result = await handleToolCall(db as unknown as PrismaClient, "user", "get_bucket_detail", { id: "bucket" });
  expect(result).toMatchObject({
    currency: "USD",
    available: "25.81",
    history: [{ month: "2026-11-01", allocated: "25.81", available: "25.81" }],
  });
});
