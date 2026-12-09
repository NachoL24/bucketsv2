import type { PrismaClient } from "@prisma/client";

import { readBudgetInputs } from "./spendable-budget";
import { overlayFixedBudgetFunding } from "../services/fixed-budget-funding";
import { agreedContactOffsetSchema } from "../features/contact-offset-contract";
import { previewBudgetClose } from "../services/budget-close-preview";

import { budgetClosePreviewInput, budgetCloseAmountPattern as amountPattern } from "../features/budget-close-contracts";
export { budgetClosePreviewInput };

const ids = { type: "string", format: "uuid" };

export const budgetClosePreviewToolDefinition = {
  name: "preview_budget_close",
  description: "Preview the current local month closing now, using the user's budget currency, stored reference and explicit protection. Uses eligible saved card reimbursement coverage as of today. No writes, actual close, historical balance or forecasts. Supply protectedAccountIds and protectedBuckets (empty only if confirmed none). Set backingAccountId when an envelope and an account represent the same protection. Without plan, returns a cumulative legacy proposal, not a historical monthly snapshot. Pass reusablePlan back as plan to keep remaining targets fixed in budget currency when FX changes. Read-only. Contact payables are netted within each person and native currency. Pending credits are not cash. Credit used to offset a payable cannot also fund a card hold. Optional agreedContactOffset reports a selected offset separately without subtracting it from an already netted reserve or saving it in the plan.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
    properties: {
      agreedContactOffset: agreedContactOffsetSchema,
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
  const { plan, scenarioRateArsPerUsd, agreedContactOffset, ...protection } = budgetClosePreviewInput.parse(args);
  return db.$transaction(async (tx) => {
    const asOf = new Date();
    const [{ overview, planned, confirmedCards, contactOffset, savedContactOffsets, contactOffsets }, user] = await Promise.all([
      readBudgetInputs(tx, userId, [], true, asOf, agreedContactOffset),
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { defaultCurrency: true, timezone: true } }),
    ]);
    return { ...previewBudgetClose(await overlayFixedBudgetFunding(tx, userId, overview, asOf), planned, protection,
      { currency: user.defaultCurrency, timeZone: user.timezone, plan, scenarioRateArsPerUsd }, asOf, confirmedCards, contactOffsets), contactOffset, savedContactOffsets };
  }, { isolationLevel: "RepeatableRead" });
}
