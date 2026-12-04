import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { getOverview } from "../services/overview";
import { previewBudgetClose } from "../services/budget-close-preview";

const ids = { type: "string", format: "uuid" };
const amountPattern = "^-?[0-9]{1,18}(?:[.][0-9]{1,24})?$";
export const budgetClosePreviewInput = z.object({
  protectedAccountIds: z.array(z.string().uuid()).max(100),
  protectedBuckets: z.array(z.object({
    bucketId: z.string().uuid(), backingAccountId: z.string().uuid().optional(),
  }).strict()).max(100),
  scenarioRateArsPerUsd: z.string().regex(/^[0-9]{1,10}(?:[.][0-9]{1,8})?$/).optional(),
  plan: z.object({
    currency: z.enum(["ARS", "USD"]), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    envelopes: z.array(z.object({
      bucketId: z.string().uuid(), remaining: z.string().regex(new RegExp(amountPattern)),
    }).strict()),
  }).strict().optional(),
}).strict();

export const budgetClosePreviewToolDefinition = {
  name: "preview_budget_close",
  description: "Preview the current local month closing now, using the user's budget currency, stored reference and explicit protection. No writes, actual close, historical balance or forecasts. Supply protectedAccountIds and protectedBuckets (empty only if confirmed none). Set backingAccountId when an envelope and an account represent the same protection. Without plan, returns a cumulative legacy proposal, not a historical monthly snapshot. Pass reusablePlan back as plan to keep remaining targets fixed in budget currency when FX changes. Read-only.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
    properties: {
      protectedAccountIds: { type: "array", maxItems: 100, items: ids },
      protectedBuckets: { type: "array", maxItems: 100, items: {
        type: "object", required: ["bucketId"], additionalProperties: false,
        properties: { bucketId: ids, backingAccountId: ids },
      } },
      scenarioRateArsPerUsd: { type: "string", description: "Optional positive reference used only in this simulation; requires a fixed plan." },
      plan: {
        type: "object", required: ["currency", "month", "envelopes"], additionalProperties: false,
        properties: { currency: { enum: ["ARS", "USD"] }, month: { type: "string" },
          envelopes: { type: "array", items: {
            type: "object", required: ["bucketId", "remaining"], additionalProperties: false,
            properties: { bucketId: ids, remaining: { type: "string", pattern: amountPattern } },
          } },
        },
      },
    },
  },
};

export async function getBudgetClosePreview(db: PrismaClient, userId: string, args: unknown) {
  const { plan, scenarioRateArsPerUsd, ...protection } = budgetClosePreviewInput.parse(args);
  return db.$transaction(async (tx) => {
    const asOf = new Date();
    const [overview, user, planned] = await Promise.all([
      getOverview(tx, userId),
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { defaultCurrency: true, timezone: true } }),
      tx.installment.findMany({
        where: { userId, status: "planned", movementId: null },
        select: { amount: true, series: { select: { cardId: true, bucketId: true, currency: true, sourceMovementId: true } } },
      }),
    ]);
    return previewBudgetClose(overview, planned.map(({ amount, series }) => ({
      ...series, amount: amount.toString(), alreadyConsumed: series.sourceMovementId !== null,
    })), protection, { currency: user.defaultCurrency, timeZone: user.timezone, plan, scenarioRateArsPerUsd }, asOf);
  }, { isolationLevel: "RepeatableRead" });
}
