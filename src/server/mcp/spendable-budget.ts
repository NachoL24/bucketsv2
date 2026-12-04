import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { getOverview } from "../services/overview";
import { summarizeSpendableBudget } from "../services/spendable-budget";

import { confirmation, readConfirmedCardCoverage } from "./confirmed-card-coverage";

const ids = { type: "string", format: "uuid" };
export const spendableBudgetInput = z.object({
  protectedAccountIds: z.array(z.string().uuid()).max(100),
  protectedBuckets: z.array(z.object({ bucketId: z.string().uuid(), backingAccountId: z.string().uuid().optional() }).strict()).max(100),
  confirmedCardReimbursements: z.array(confirmation).max(100).optional(),
}).strict();

export const spendableBudgetToolDefinition = {
  name: "get_spendable_budget",
  description: "Read-only estimated ARS spending room, unassigned money, and supported spendable amount for each ordinary envelope. Use the stored manual ARS/USD reference, not a live quote. Supply explicitly confirmed protected accounts and envelopes; [] means explicitly none, never guess from names. For a protected envelope covering the same funds in a listed protected account, link its backingAccountId; omit the backing ID only for separate protection. Fetch IDs using get_overview. Does not move money, pay debt, fund or reset envelopes. Pending receivables are not cash. For explicitly confirmed card reimbursements, pass the open recovery ID, confirmed amount, and promised latest date; include the verified due date if the charge is not linked to a stored statement. Do not infer these. Optionally pass owned ledger payment IDs and amounts verified by a statement to apply only to a cycle closed before the charge. Do not infer prior-cycle payment allocation from date or amount. Returns one unassigned amount, reducing only the eligible unpaid card hold. Confirmations apply to this read only.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
    properties: {
      confirmedCardReimbursements: { type: "array", maxItems: 100, items: {
        type: "object", additionalProperties: false, required: ["recoveryId", "amount", "receivedBy"],
        properties: { recoveryId: ids, amount: { type: "string" }, receivedBy: { type: "string", format: "date" },
          statementDueOn: { type: "string", format: "date" },
          priorStatementPayments: { type: "array", maxItems: 20, items: {
            type: "object", additionalProperties: false, required: ["paymentMovementId", "statementClosedOn", "amountApplied"],
            properties: { paymentMovementId: ids, statementClosedOn: { type: "string", format: "date" }, amountApplied: { type: "string" } },
          } },
        },
      } },
      protectedAccountIds: { type: "array", maxItems: 100, items: ids },
      protectedBuckets: { type: "array", maxItems: 100, items: {
        type: "object", required: ["bucketId"], additionalProperties: false,
        properties: { bucketId: ids, backingAccountId: ids },
      } },
    },
  },
};

export async function readSpendableBudget(tx: Prisma.TransactionClient, userId: string, protection: z.infer<typeof spendableBudgetInput>) {
  const [overview, planned, coverage] = await Promise.all([
    getOverview(tx, userId),
    tx.installment.findMany({
      where: { userId, status: "planned", movementId: null },
      select: { amount: true, series: { select: { cardId: true, bucketId: true, currency: true, sourceMovementId: true } } },
    }),
    readConfirmedCardCoverage(tx, userId, protection.confirmedCardReimbursements ?? []),
  ]);
  return {
    ...summarizeSpendableBudget(overview, planned.map(({ amount, series }) => ({
      ...series, amount: amount.toString(), alreadyConsumed: series.sourceMovementId !== null,
    })), protection, coverage.cards),
    cardCoverageChecks: coverage.decisions,
  };
}

export async function getSpendableBudget(db: PrismaClient, userId: string, args: unknown) {
  const protection = spendableBudgetInput.parse(args);
  return db.$transaction((tx) => readSpendableBudget(tx, userId, protection), { isolationLevel: "RepeatableRead" });
}
