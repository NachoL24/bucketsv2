import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { getOverview } from "../services/overview";
import { agreedContactOffsetInput, agreedContactOffsetSchema, type AgreedContactOffset } from "../features/contact-offset-contract";
import { readSavedContactBudgetOffsets } from "../services/saved-contact-budget-offset";
import { readAgreedContactOffset } from "../services/budget-contact-offset";
import { summarizeSpendableBudget } from "../services/spendable-budget";
import { previewFixedBudgetFunding } from "../services/fixed-budget-funding-preview";

import { readSavedReimbursementConfirmations } from "../services/reimbursement-confirmations";
import { confirmation, readConfirmedCardCoverage } from "./confirmed-card-coverage";

const ids = { type: "string", format: "uuid" };
export const spendableBudgetInput = z.object({
  protectedAccountIds: z.array(z.string().uuid()).max(100),
  protectedBuckets: z.array(z.object({ bucketId: z.string().uuid(), backingAccountId: z.string().uuid().optional() }).strict()).max(100),
  confirmedCardReimbursements: z.array(confirmation).max(100).optional(),
  agreedContactOffset: agreedContactOffsetInput.optional(),
}).strict();

export const spendableBudgetToolDefinition = {
  name: "get_spendable_budget",
  description: "Read-only estimated ARS spending room, unassigned money, and supported spendable amount for each ordinary envelope. Use the stored manual ARS/USD reference, not a live quote. Supply explicitly confirmed protected accounts and envelopes; [] means explicitly none, never guess from names. For a protected envelope covering the same funds in a listed protected account, link its backingAccountId; omit the backing ID only for separate protection. Fetch IDs using get_overview. Does not move money, pay debt, fund or reset envelopes. Pending receivables are not cash. For explicitly confirmed card reimbursements, pass the open recovery ID, confirmed amount, and promised latest date; include the verified due date if the charge is not linked to a stored statement. Do not infer these. Optionally pass owned ledger payment IDs and amounts verified by a statement to apply only to a cycle closed before the charge. Do not infer prior-cycle payment allocation from date or amount. Returns one unassigned amount. Eligible confirmed reimbursements reduce only the unpaid card hold. Contact payables are netted within each person and native currency. Credit used to offset a payable cannot also fund a card hold. Surplus credits never increase cash. Saved confirmations load automatically. Explicit read-only inputs override the saved confirmation for that recovery ID for this call only; they are never added to it. Optional agreedContactOffset returns details for an explicitly agreed offset on selected payables; it does not reduce an already netted reserve again. Never infer or persist it. Saved contact agreements are revalidated automatically; an explicit scenario replaces the saved agreement for the same contact and currency for this read only.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
    properties: {
      agreedContactOffset: agreedContactOffsetSchema,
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

export async function readBudgetInputs(tx: Prisma.TransactionClient, userId: string, overrides: z.infer<typeof confirmation>[] = [], includeSavedCardConfirmations = true, asOf = new Date(), agreedContactOffset?: AgreedContactOffset,
  ledgerThrough?: { instant: Date; periodStart: Date },
  includeSettledEnvelopePositions = false,
) {
  const [overview, planned, saved, contactOffset, savedContactOffsets] = await Promise.all([
    getOverview(tx, userId, {
      asOf,
      ...(ledgerThrough ? { ledgerThrough } : {}),
      ...(includeSettledEnvelopePositions ? { includeSettledEnvelopePositions: true } : {}),
    }),
    tx.installment.findMany({
      where: { userId, status: "planned", movementId: null },
      select: { amount: true, reservedAmount: true, series: { select: { cardId: true, bucketId: true, currency: true, sourceMovementId: true, reservationCurrency: true } } },
    }),
    includeSavedCardConfirmations ? readSavedReimbursementConfirmations(tx, userId, true, asOf) : [],
    agreedContactOffset ? readAgreedContactOffset(tx, userId, agreedContactOffset) : undefined,
    readSavedContactBudgetOffsets(tx, userId, agreedContactOffset),
  ]);
  const overrideIds = new Set(overrides.map((row) => row.recoveryId));
  const onlySaved = saved.filter((row) => !overrideIds.has(row.recoveryId));
  const coverage = await readConfirmedCardCoverage(tx, userId, [
    ...overrides,
    ...onlySaved.filter((row) => row.status === "confirmed").map((row) =>
      ({ recoveryId: row.recoveryId, amount: row.remainingConfirmedAmount, receivedBy: row.receivedBy })),
  ], asOf);
  return {
    overview,
    planned: planned.map(({ amount, reservedAmount, series }) => ({
      ...series, amount: amount.toString(), alreadyConsumed: series.sourceMovementId !== null,
      ...(series.reservationCurrency ? { reserved: { currency: series.reservationCurrency, amount: reservedAmount.toString() } } : {}),
    })),
    confirmedCards: coverage.cards, contactOffset, savedContactOffsets,
    contactOffsets: [...savedContactOffsets.flatMap(({ preview }) => preview ? [preview] : []), ...(contactOffset ? [contactOffset] : [])],
    cardCoverageChecks: [
      ...coverage.decisions,
      ...onlySaved.filter((row) => row.status !== "confirmed").map(({ recoveryId, status }) => ({ recoveryId, status })),
    ],
  };
}

export async function readSpendableBudget(tx: Prisma.TransactionClient, userId: string, protection: z.infer<typeof spendableBudgetInput>, includeSavedCardConfirmations = true) {
  const { overview, planned, confirmedCards, cardCoverageChecks, contactOffset, savedContactOffsets, contactOffsets } = await readBudgetInputs(
    tx, userId, protection.confirmedCardReimbursements, includeSavedCardConfirmations, undefined, protection.agreedContactOffset,
  );
  return { ...summarizeSpendableBudget(overview, planned, protection, confirmedCards, contactOffsets), cardCoverageChecks, contactOffset, savedContactOffsets };
}

export async function getSpendableBudget(db: PrismaClient, userId: string, args: unknown) {
  const protection = spendableBudgetInput.parse(args);
  return db.$transaction((tx) => readSpendableBudget(tx, userId, protection), { isolationLevel: "RepeatableRead" });
}

const fixedFundingPreviewInput = spendableBudgetInput.pick({ protectedAccountIds: true, protectedBuckets: true }).extend({
  allocations: z.array(z.object({ bucketId: z.string().uuid(), amountArs: z.string() }).strict()).min(1).max(100),
});

export const fixedFundingPreviewToolDefinition = {
  name: "preview_fixed_budget_funding",
  description: "Preview fixed ARS assignments to ordinary ARS spending envelopes from the pooled budget, not from a source account or currency. Supply explicitly selected savings protections as for get_spendable_budget. Includes saved card reimbursement confirmations and contact offsets. Shows the overage cleared, new spending room, estimated unassigned money and any shortfall. The amounts are a proposal only; this tool does not apply them or move money.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets", "allocations"],
    properties: {
      protectedAccountIds: spendableBudgetToolDefinition.inputSchema.properties.protectedAccountIds,
      protectedBuckets: spendableBudgetToolDefinition.inputSchema.properties.protectedBuckets,
      allocations: { type: "array", minItems: 1, maxItems: 100, items: {
        type: "object", additionalProperties: false, required: ["bucketId", "amountArs"],
        properties: { bucketId: ids, amountArs: { type: "string" } },
      } },
    },
  },
};

export async function getFixedBudgetFundingPreview(db: PrismaClient, userId: string, args: unknown) {
  const { allocations, ...protection } = fixedFundingPreviewInput.parse(args);
  return db.$transaction(async (tx) => {
    const { overview, planned, confirmedCards, contactOffsets } = await readBudgetInputs(tx, userId);
    return previewFixedBudgetFunding(overview, allocations, planned, protection, confirmedCards, contactOffsets);
  }, { isolationLevel: "RepeatableRead" });
}
