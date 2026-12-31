import { createHash } from "node:crypto";
import { money } from "@/lib/money";
import { isPrismaTransactionConflict } from "../services/prisma-transaction-errors";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { getOverview } from "../services/overview";
import { agreedContactOffsetInput, agreedContactOffsetSchema, type AgreedContactOffset } from "../features/contact-offset-contract";
import { readSavedContactBudgetOffsets } from "../services/saved-contact-budget-offset";
import { readAgreedContactOffset } from "../services/budget-contact-offset";
import { summarizeSpendableBudget } from "../services/spendable-budget";
import { previewFixedBudgetAdjustment, previewFixedBudgetFunding } from "../services/fixed-budget-funding-preview";
import { attributeFixedBudgetReleases, fixedFundingAllocations, overlayFixedBudgetFunding, readActiveFixedBudgetAllocations } from "../services/fixed-budget-funding";

import { confirmedBudgetProtection, readLatestBudgetClose } from "../services/confirmed-budget-protection";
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
  const asOf = new Date();
  const { overview, planned, confirmedCards, cardCoverageChecks, contactOffset, savedContactOffsets, contactOffsets } = await readBudgetInputs(
    tx, userId, protection.confirmedCardReimbursements, includeSavedCardConfirmations, asOf, protection.agreedContactOffset,
  );
  const withFixedFunding = await overlayFixedBudgetFunding(tx, userId, overview, asOf);
  return { ...summarizeSpendableBudget(withFixedFunding, planned, protection, confirmedCards, contactOffsets), cardCoverageChecks, contactOffset, savedContactOffsets };
}

export async function getSpendableBudget(db: PrismaClient, userId: string, args: unknown) {
  const protection = spendableBudgetInput.parse(args);
  return db.$transaction((tx) => readSpendableBudget(tx, userId, protection), { isolationLevel: "RepeatableRead" });
}

const fixedFundingPreviewInput = spendableBudgetInput.pick({ protectedAccountIds: true, protectedBuckets: true }).extend({
  allocations: fixedFundingAllocations,
});

export const fixedFundingPreviewToolDefinition = {
  name: "preview_fixed_budget_funding",
  description: "Preview fixed ARS assignments to ordinary spending envelopes in ARS from the pooled budget, not from a source account or currency. Supply explicitly selected savings protections as for get_spendable_budget. Includes saved card reimbursement confirmations and contact offsets. Shows the overage cleared, new spending room, estimated unassigned money and any shortfall. The amounts are a proposal only; this tool does not apply them or move money.",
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

const confirmFixedFundingInput = fixedFundingPreviewInput.extend({
  confirm: z.literal(true),
  previewToken: z.string().regex(/^[0-9a-f]{64}$/),
  clientMutationId: z.string().uuid(),
});

export const confirmFixedFundingToolDefinition = {
  name: "confirm_fixed_budget_funding",
  description: "Confirm a reviewed fixed ARS assignment to ordinary spending envelopes in ARS. Reuse the identical preview allocations, protection selection and preview token, and a stable clientMutationId on retry. Rejects a stale or underfunded preview. Saves only a budget assignment; never exchanges money, records a bank movement or creates a native card reserve. Existing historical allocations remain unchanged.",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: [...fixedFundingPreviewToolDefinition.inputSchema.required, "confirm", "previewToken", "clientMutationId"],
    properties: { ...fixedFundingPreviewToolDefinition.inputSchema.properties,
      confirm: { type: "boolean", const: true }, previewToken: { type: "string", pattern: "^[0-9a-f]{64}$" }, clientMutationId: ids },
  },
};

function digest(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

async function prepareFixedFunding(
  tx: Prisma.TransactionClient, userId: string, input: z.infer<typeof fixedFundingPreviewInput>, asOf: Date,
) {
  const { allocations, ...protection } = input;
  const { overview, planned, confirmedCards, contactOffsets } = await readBudgetInputs(tx, userId, [], true, asOf);
  const overlaid = await overlayFixedBudgetFunding(tx, userId, overview, asOf);
  const preview = previewFixedBudgetFunding(overlaid, allocations, planned, protection, confirmedCards, contactOffsets);
  return { ...preview, previewToken: digest({ version: 1, userId, input, fxRate: overview.fxRateUsdArs, preview }) };
}

export async function getFixedBudgetFundingPreview(db: PrismaClient, userId: string, args: unknown) {
  const input = fixedFundingPreviewInput.parse(args);
  return db.$transaction((tx) => prepareFixedFunding(tx, userId, input, new Date()), { isolationLevel: "RepeatableRead" });
}

type FundingPreview = Awaited<ReturnType<typeof prepareFixedFunding>>;

async function commitFixedFunding(
  db: PrismaClient, userId: string, clientMutationId: string, signature: string,
  prepare: (tx: Prisma.TransactionClient, asOf: Date) => Promise<{ allocations: ReturnType<typeof attributeFixedBudgetReleases>; preview: FundingPreview }>,
) {
  const apply = () => db.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE users SET updated_at = updated_at WHERE id = ${userId}::uuid`;
    const where = { userId_mutationId: { userId, mutationId: clientMutationId } };
    const previous = await tx.fixedBudgetFunding.findUnique({ where });
    if (previous) {
      if (previous.signature !== signature) throw new Error("Esa clave ya se usó para otro fondeo.");
      return previous.result;
    }
    const asOf = new Date();
    const { allocations, preview } = await prepare(tx, asOf);
    if (!preview.canApply) throw new Error("El presupuesto no alcanza o falta una cotización válida.");
    const result = { success: true, fundingId: clientMutationId, ...preview };
    await tx.fixedBudgetFunding.create({ data: {
      userId, mutationId: clientMutationId, signature, previewToken: preview.previewToken,
      allocations, result, createdAt: asOf,
    } });
    return result;
  }, { isolationLevel: "Serializable", maxWait: 15000, timeout: 30000 });
  for (let attempt = 1; ; attempt++) {
    try {
      return await apply();
    } catch (error) {
      if (attempt >= 3 || !isPrismaTransactionConflict(error)) throw error;
    }
  }
}

export async function confirmFixedBudgetFunding(db: PrismaClient, userId: string, args: unknown) {
  const { confirm, previewToken, clientMutationId, ...input } = confirmFixedFundingInput.parse(args);
  const signature = digest({ confirm, input, previewToken });
  return commitFixedFunding(db, userId, clientMutationId, signature, async (tx, asOf) => {
    const preview = await prepareFixedFunding(tx, userId, input, asOf);
    if (preview.previewToken !== previewToken) throw new Error("El presupuesto cambió. Volvé a revisar la vista previa.");
    return { allocations: input.allocations, preview };
  });
}

// Explicit ARS amount submitted by the authenticated dashboard. Never accept
// protection choices from this client; use the same confirmed close as Inicio
// and recheck coverage atomically with the write.
export const dashboardBudgetFundInput = z.object({
  bucketId: z.string().uuid(),
  amountArs: z.string(),
  clientMutationId: z.string().uuid(),
}).strict();

export const dashboardBudgetReleaseInput = dashboardBudgetFundInput.extend({
  toBucketId: z.string().uuid().optional(),
}).strict();

export async function fundDashboardBucket(db: PrismaClient, userId: string, args: unknown) {
  const { bucketId, amountArs, clientMutationId } = dashboardBudgetFundInput.parse(args);
  const allocations = fixedFundingAllocations.parse([{ bucketId, amountArs }]);
  return adjustDashboardBudget(db, userId, clientMutationId, allocations, false);
}

export async function releaseDashboardBucket(db: PrismaClient, userId: string, args: unknown) {
  const { bucketId, amountArs, clientMutationId, toBucketId } = dashboardBudgetReleaseInput.parse(args);
  fixedFundingAllocations.parse([{ bucketId, amountArs }]);
  if (toBucketId === bucketId) throw new Error("Elegí otro sobre de destino.");
  const allocations = [{ bucketId, amountArs: money(amountArs).negated().toString() }];
  if (toBucketId) allocations.push({ bucketId: toBucketId, amountArs });
  return adjustDashboardBudget(db, userId, clientMutationId, allocations, true);
}

async function adjustDashboardBudget(db: PrismaClient, userId: string, clientMutationId: string,
  allocations: z.infer<typeof fixedFundingAllocations>, allowRelease: boolean,
) {
  const signature = digest(allowRelease ? { dashboardRelease: true, allocations } : { dashboard: true, allocations });
  await commitFixedFunding(db, userId, clientMutationId, signature, async (tx, asOf) => {
    const close = await readLatestBudgetClose(tx, userId, asOf);
    if (!close) throw new Error("Falta un cierre con protecciones confirmadas.");
    const { overview, planned, confirmedCards, contactOffsets } = await readBudgetInputs(tx, userId, [], true, asOf);
    const protection = confirmedBudgetProtection(overview, close);
    if (!protection) throw new Error("Revisá las protecciones del presupuesto antes de fondear.");
    const overlaid = await overlayFixedBudgetFunding(tx, userId, overview, asOf);
    const preview = previewFixedBudgetAdjustment(overlaid, allocations, allowRelease, planned, protection, confirmedCards, contactOffsets);
    const stored = allowRelease
      ? attributeFixedBudgetReleases(allocations, await readActiveFixedBudgetAllocations(tx, userId, asOf))
      : allocations;
    return { allocations: stored, preview: { ...preview, previewToken: digest({ version: 1, userId, close, allocations: stored, fxRate: overview.fxRateUsdArs, preview }) } };
  });
  return { success: true as const };
}
