import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { fxBudgetMonthSchema, fxSelectionSchema } from "@/lib/fx-allocation";
import { allocateExchange, exchangeAllocationPreviewToken, previewExchangeAllocation } from "../services/fx-allocation";

const selection = fxSelectionSchema.strict();
const previewInput = z.object({
  exchangeId: z.string().uuid(),
  selections: z.array(selection).max(50).default([]),
  budgetMonth: fxBudgetMonthSchema.optional(),
}).strict();
const applyInput = previewInput.extend({
  selections: z.array(selection).min(1).max(50),
  previewToken: z.string().regex(/^[0-9a-f]{64}$/),
  clientMutationId: z.string().uuid(),
}).strict();

const exchangeId = { type: "string", format: "uuid" };
const budgetMonth = { type: "string", pattern: "^[1-9][0-9]{3}-(0[1-9]|1[0-2])$", description: "Budget month in YYYY-MM (user time zone), from the exchange month through the current month. Defaults to the current month. Historical allocations preview affected bucket slices at month close and carry forward." };
const selections = {
  type: "array", maxItems: 50,
  items: {
    type: "object", additionalProperties: false,
    properties: {
      bucketFromId: { type: "string", format: "uuid" },
      bucketToId: { type: "string", format: "uuid" },
      amountFrom: { type: "string", description: "Positive amount in the exchange source currency, up to four decimals." },
    },
    required: ["bucketFromId", "bucketToId", "amountFrom"],
  },
};

export const exchangeAllocationToolDefinitions = [
  {
    name: "preview_exchange_allocation",
    description: "Review only the budget allocation of an explicitly selected, already-recorded currency exchange. Omit selections to inspect remaining capacity, available bucket balances and previous receipts. With selections, preview how much to assign in each currency and show that preview before applying. Does not write anything.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { exchangeId, budgetMonth, selections }, required: ["exchangeId"],
    },
  },
  {
    name: "apply_exchange_allocation",
    description: "Apply only the reviewed budget allocations against an existing exchange. Does not change account balances, replay the exchange or pay a card. Send the exact reviewed month (when specified), selections and previewToken. On an uncertain result retry the identical request with the same clientMutationId. A stale preview must be refreshed and reviewed.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { exchangeId, budgetMonth, selections: { ...selections, minItems: 1 }, previewToken: { type: "string" }, clientMutationId: { type: "string", format: "uuid" } },
      required: ["exchangeId", "selections", "previewToken", "clientMutationId"],
    },
  },
];

export async function handleExchangeAllocationToolCall(db: PrismaClient, userId: string, name: string, args: unknown) {
  if (name === "preview_exchange_allocation") {
    const preview = await previewExchangeAllocation(db, userId, previewInput.parse(args));
    return { ...preview, previewToken: preview.plan.rows.length ? exchangeAllocationPreviewToken(userId, preview) : null };
  }
  if (name !== "apply_exchange_allocation") throw new Error("Unknown exchange allocation tool");

  const { exchangeId, selections, budgetMonth, previewToken, clientMutationId: requestId } = applyInput.parse(args);
  const input = { exchangeId, requestId, selections, ...(budgetMonth !== undefined ? { budgetMonth, previewToken } : {}) };
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const existing = await tx.fxAllocation.findUnique({ where: { userId_requestId: { userId, requestId } } });
    // The shared service validates that retries match the original selection.
    if (existing) return allocateExchange(tx, userId, input);
    const preview = await previewExchangeAllocation(tx, userId, input);
    if (exchangeAllocationPreviewToken(userId, preview) !== previewToken) {
      throw new TRPCError({ code: "CONFLICT", message: "El presupuesto cambió. Volvé a revisar la vista previa antes de confirmar." });
    }
    return allocateExchange(tx, userId, input);
  }, { maxWait: 15000, timeout: 30000 });
}
