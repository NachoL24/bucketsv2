import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { money } from "@/lib/money";
import { projectContactBudgetPositions, readContactBudgetLedger } from "../services/contact-wealth";
import { projectBudgetReimbursements } from "../services/budget-reimbursement-projection";
import { readSpendableBudget, spendableBudgetInput, spendableBudgetToolDefinition } from "./spendable-budget";

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Expected a valid calendar date");
const amount = z.string().refine((value) => /^\d{1,14}(?:\.\d{1,4})?$/.test(value) && money(value).gt(0), "Amount must be positive");

export const budgetReimbursementProjectionInput = spendableBudgetInput.omit({ confirmedCardReimbursements: true, agreedContactOffset: true }).extend({
  horizon: calendarDate,
  confirmations: z.array(z.object({
    recoveryId: z.string().uuid(), amount, receivedBy: calendarDate,
  }).strict()).max(100),
}).strict();

export const budgetReimbursementProjectionToolDefinition = {
  name: "preview_budget_reimbursements",
  description: "Legacy what-if comparison; for one current Para asignar with confirmed card coverage use get_spendable_budget instead. Read-only ARS comparison of what can be assigned today versus after explicitly confirmed pending reimbursements by the supplied date. Never infer a promised date or amount, never post a receipt. Use list_recoveries for owned open IDs, confirmations are hypothetical inputs and are not saved. Dates are local calendar dates; an upper bound the user confirmed is allowed. The scenario recalculates per-person contact holds after simulated receipts and keeps other obligations and allocations fixed.",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: ["protectedAccountIds", "protectedBuckets", "horizon", "confirmations"],
    properties: {
      protectedAccountIds: spendableBudgetToolDefinition.inputSchema.properties.protectedAccountIds,
      protectedBuckets: spendableBudgetToolDefinition.inputSchema.properties.protectedBuckets,
      horizon: { type: "string", format: "date" },
      confirmations: { type: "array", maxItems: 100, items: {
        type: "object", required: ["recoveryId", "amount", "receivedBy"], additionalProperties: false,
        properties: { recoveryId: { type: "string", format: "uuid" }, amount: { type: "string" }, receivedBy: { type: "string", format: "date" } },
      } },
    },
  },
};

export async function previewBudgetReimbursements(db: PrismaClient, userId: string, args: unknown) {
  const { confirmations, horizon, ...protection } = budgetReimbursementProjectionInput.parse(args);
  const ids = [...new Set(confirmations.map((row) => row.recoveryId))];
  if (ids.length !== confirmations.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede contar dos veces el mismo recupero." });
  }
  return db.$transaction(async (tx) => {
    const [current, open] = await Promise.all([
      // This scenario supplies its own card receipts, but keeps existing contact agreements.
      readSpendableBudget(tx, userId, protection, false),
      ids.length === 0 ? [] : tx.recovery.findMany({
        where: { userId, id: { in: ids }, status: "open", movement: { is: { userId } } },
        select: { id: true, amount: true, currency: true, movementId: true },
      }),
    ]);
    const byId = new Map(open.map((row) => [row.id, row]));
    const receipts = confirmations.map((row) => {
      const record = byId.get(row.recoveryId);
      if (!record || money(row.amount).gt(record.amount.toString())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "El recupero no está abierto o el importe supera lo pendiente." });
      }
      return { ...row, currency: record.currency };
    });
    const included = receipts.filter((row) => row.receivedBy <= horizon);
    const projectedContactPositions = current.contactBudgetPositions === null || included.length === 0
      ? undefined
      : projectContactBudgetPositions(await readContactBudgetLedger(tx, userId), included.map((receipt) => ({
        ...receipt, movementId: byId.get(receipt.recoveryId)!.movementId,
      })));
    return projectBudgetReimbursements(current, receipts, horizon, projectedContactPositions);
  }, { isolationLevel: "RepeatableRead" });
}
