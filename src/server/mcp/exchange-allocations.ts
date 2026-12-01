import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { fxSelectionSchema } from "@/lib/fx-allocation";
import { allocateExchange, previewExchangeAllocation } from "../services/fx-allocation";

const selection = fxSelectionSchema.strict();
const previewInput = z.object({
  exchangeId: z.string().uuid(),
  selections: z.array(selection).max(50).default([]),
}).strict();
const applyInput = previewInput.extend({
  selections: z.array(selection).min(1).max(50),
  previewToken: z.string().regex(/^[0-9a-f]{64}$/),
  clientMutationId: z.string().uuid(),
}).strict();

const exchangeId = { type: "string", format: "uuid" };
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
      properties: { exchangeId, selections }, required: ["exchangeId"],
    },
  },
  {
    name: "apply_exchange_allocation",
    description: "Apply only the reviewed budget allocations against an existing exchange. Does not change account balances, replay the exchange or pay a card. Send the exact reviewed selections and previewToken. On an uncertain result retry the identical request with the same clientMutationId. A stale preview must be refreshed and reviewed.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { exchangeId, selections: { ...selections, minItems: 1 }, previewToken: { type: "string" }, clientMutationId: { type: "string", format: "uuid" } },
      required: ["exchangeId", "selections", "previewToken", "clientMutationId"],
    },
  },
];

function tokenFor(userId: string, preview: Awaited<ReturnType<typeof previewExchangeAllocation>>) {
  return createHash("sha256").update(JSON.stringify({
    userId, exchange: preview.exchange, plan: preview.plan,
    toAssign: preview.toAssign, after: preview.after,
    buckets: preview.buckets.filter(bucket => preview.plan.rows.some(
      row => row.bucketFromId === bucket.id || row.bucketToId === bucket.id,
    )).map(({ id, firm, reserves }) => ({ id, firm, reserves: Object.entries(reserves).sort() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  })).digest("hex");
}

export async function handleExchangeAllocationToolCall(db: PrismaClient, userId: string, name: string, args: unknown) {
  if (name === "preview_exchange_allocation") {
    const preview = await previewExchangeAllocation(db, userId, previewInput.parse(args));
    return { ...preview, previewToken: preview.plan.rows.length ? tokenFor(userId, preview) : null };
  }
  if (name !== "apply_exchange_allocation") throw new Error("Unknown exchange allocation tool");

  const { exchangeId, selections, previewToken, clientMutationId: requestId } = applyInput.parse(args);
  const input = { exchangeId, requestId, selections };
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const existing = await tx.fxAllocation.findUnique({ where: { userId_requestId: { userId, requestId } } });
    // The shared service validates that retries match the original selection.
    if (existing) return allocateExchange(tx, userId, input);
    const preview = await previewExchangeAllocation(tx, userId, input);
    if (tokenFor(userId, preview) !== previewToken) {
      throw new TRPCError({ code: "CONFLICT", message: "El presupuesto cambió. Volvé a revisar la vista previa antes de confirmar." });
    }
    return allocateExchange(tx, userId, input);
  }, { maxWait: 15000, timeout: 30000 });
}
