import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";

import { getOverview } from "../services/overview";
import { handleToolCall, toolDefinitions } from "./tools";

vi.mock("../services/overview", () => ({ getOverview: vi.fn() }));

it("registers the MCP tool with read scope and fetches one coherent user snapshot", async () => {
  const tool = "get_spendable_budget";
  expect(toolDefinitions.some((row) => row.name === tool)).toBe(true);
  const getInstallments = vi.fn().mockResolvedValue([]);
  const tx = { installment: { findMany: getInstallments } };
  const transaction = vi.fn(async (fn) => fn(tx));
  const db = { $transaction: transaction } as unknown as PrismaClient;
  vi.mocked(getOverview).mockResolvedValue({
    accounts: [], buckets: [], fxRateUsdArs: null,
    netWorth: { contactDebtByCurrency: [] },
  } as unknown as Awaited<ReturnType<typeof getOverview>>);

  const protection = { protectedAccountIds: [], protectedBuckets: [] };
  await expect(handleToolCall(db, "user-x", tool, protection, [])).rejects.toThrow(/buckets:read/);
  await expect(handleToolCall(db, "user-x", tool, {}, ["buckets:read"])).rejects.toThrow();
  expect(transaction).not.toHaveBeenCalled();
  await expect(handleToolCall(db, "user-x", tool, protection, ["buckets:read"])).resolves
    .toMatchObject({ totalSpendableArs: "0", toAssignArs: "0", buckets: [] });
  expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  expect(getOverview).toHaveBeenCalledWith(tx, "user-x");
  expect(getInstallments).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-x", status: "planned", movementId: null } }));
});
