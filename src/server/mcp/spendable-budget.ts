import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { getOverview } from "../services/overview";
import { summarizeSpendableBudget } from "../services/spendable-budget";

const ids = { type: "string", format: "uuid" };
export const spendableBudgetInput = z.object({
  protectedAccountIds: z.array(z.string().uuid()).max(100),
  protectedBuckets: z.array(z.object({ bucketId: z.string().uuid(), backingAccountId: z.string().uuid().optional() }).strict()).max(100),
}).strict();

export const spendableBudgetToolDefinition = {
  name: "get_spendable_budget",
  description: "Read-only estimated ARS spending room, unassigned money, and supported spendable amount for each ordinary envelope. Use the stored manual ARS/USD reference, not a live quote. Supply explicitly confirmed protected accounts and envelopes; [] means explicitly none, never guess from names. For a protected envelope covering the same funds in a listed protected account, link its backingAccountId; omit the backing ID only for separate protection. Fetch IDs using get_overview. Does not move money, pay debt, fund or reset envelopes. Pending receivables are not cash.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
    properties: {
      protectedAccountIds: { type: "array", maxItems: 100, items: ids },
      protectedBuckets: { type: "array", maxItems: 100, items: {
        type: "object", required: ["bucketId"], additionalProperties: false,
        properties: { bucketId: ids, backingAccountId: ids },
      } },
    },
  },
};

export async function readSpendableBudget(tx: Prisma.TransactionClient, userId: string, protection: z.infer<typeof spendableBudgetInput>) {
  const [overview, planned] = await Promise.all([
    getOverview(tx, userId),
    tx.installment.findMany({
      where: { userId, status: "planned", movementId: null },
      select: { amount: true, series: { select: { cardId: true, bucketId: true, currency: true, sourceMovementId: true } } },
    }),
  ]);
  return summarizeSpendableBudget(overview, planned.map(({ amount, series }) => ({
    ...series, amount: amount.toString(), alreadyConsumed: series.sourceMovementId !== null,
  })), protection);
}

export async function getSpendableBudget(db: PrismaClient, userId: string, args: unknown) {
  const protection = spendableBudgetInput.parse(args);
  return db.$transaction((tx) => readSpendableBudget(tx, userId, protection), { isolationLevel: "RepeatableRead" });
}
