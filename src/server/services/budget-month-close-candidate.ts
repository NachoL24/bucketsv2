import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { budgetCloseCutoffInput, cutoffCalendar, readBudgetCloseCutoff } from "./budget-close-cutoff";
import { budgetCloseMonth, budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { historicalAccountAnchorInput } from "./historical-account-anchors";
import { planBudgetMonthCloseOffsets } from "./budget-month-close-offsets";

export const budgetMonthCloseInput = budgetCloseProtectionInput.extend({
  month: budgetCloseMonth,
  accountAnchors: z.array(historicalAccountAnchorInput).max(500),
}).strict();

export function normalizeBudgetMonthCloseInput(args: unknown) {
  const input = budgetMonthCloseInput.parse(args);
  const sorted = {
    month: input.month,
    accountAnchors: input.accountAnchors.map(({ accountId, currency, opening, closing }) => (
      { accountId, currency, opening, closing }
    )).sort((a, b) => a.accountId.localeCompare(b.accountId)),
    protectedAccountIds: [...input.protectedAccountIds].sort(),
    protectedBuckets: input.protectedBuckets.map(({ bucketId, backingAccountId }) => (
      { bucketId, backingAccountId }
    )).sort((a, b) => a.bucketId.localeCompare(b.bucketId)),
  };
  const duplicated = (values: string[]) => new Set(values).size !== values.length;
  if (duplicated(sorted.accountAnchors.map(({ accountId }) => accountId)) ||
    duplicated(sorted.protectedAccountIds) || duplicated(sorted.protectedBuckets.map(({ bucketId }) => bucketId)) ||
    sorted.protectedBuckets.some(({ backingAccountId }) => backingAccountId && !sorted.protectedAccountIds.includes(backingAccountId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "No repitas cuentas ni sobres y verificá el respaldo protegido." });
  }
  return sorted;
}

// Returns no confirmation capability. The rest of the close engine still
// needs to validate obligations and use these offsets consistently in reads.
export async function readBudgetMonthCloseCandidate(
  tx: Prisma.TransactionClient, userId: string, args: unknown, asOf: Date,
) {
  const input = normalizeBudgetMonthCloseInput(args);
  const data = await readBudgetCloseCutoff(tx, userId, budgetCloseCutoffInput.parse({
    month: input.month,
    reconstruct: true,
    accountAnchors: input.accountAnchors.length ? input.accountAnchors : undefined,
    openingPlan: { protectedBucketIds: input.protectedBuckets.map(({ bucketId }) => bucketId) },
  }), asOf);
  if (!data.reconstruction || !data.envelopeOpening) throw new Error("Missing close reconstruction.");
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId }, select: { defaultCurrency: true, fxRateUsdArs: true },
  });
  const nativeAccounts = new Set(data.reconstruction.accounts.filter(({ type }) => type !== "credit_card").map(({ id }) => id));
  const ordinaryBuckets = new Set(data.envelopeOpening.envelopes.filter(({ policy }) => policy !== "payment_reserve").map(({ id }) => id));
  if (input.protectedAccountIds.some(id => !nativeAccounts.has(id)) ||
    input.protectedBuckets.some(({ bucketId }) => !ordinaryBuckets.has(bucketId))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Una cuenta o sobre protegido no pertenece a este presupuesto." });
  }

  const nextEnd = cutoffCalendar(data.timeZone).firstLocalInstant(data.nextMonth);
  const plan = planBudgetMonthCloseOffsets(data.envelopeOpening);
  const blockers: string[] = [];
  if (!data.cashEvidence?.allCashAnchorsMatch) blockers.push("CASH_ANCHORS_UNVERIFIED");
  if (cutoffCalendar(data.timeZone).monthOf(asOf) !== data.nextMonth) blockers.push("NEXT_MONTH_IS_NOT_CURRENT");
  if (plan.blockers.length) blockers.push("ENVELOPE_RECALCULATION_REQUIRED");
  // No export or UI should suggest this partial candidate is ready to apply.
  blockers.push("OBLIGATION_AND_BALANCE_INTEGRATION_REQUIRED");
  const stateFingerprint = createHash("sha256").update(JSON.stringify([
    data.reconstruction, data.draft, data.activity, data.cashEvidence, user.fxRateUsdArs?.toString() ?? null,
  ])).digest("hex");
  return {
    choiceKey: JSON.stringify(input),
    currency: user.defaultCurrency,
    cutoff: nextEnd,
    stateFingerprint,
    blockers,
    snapshot: {
      offsets: plan.offsets,
      opening: data.envelopeOpening,
      // Store null rather than relying on JSON's behavior for undefined.
      accountComparison: data.accountComparison ?? null,
      cardActivity: data.reconstruction.cardActivity,
      protectedAccountIds: input.protectedAccountIds,
      protectedBuckets: input.protectedBuckets.map(({ bucketId, backingAccountId }) => ({
        bucketId, backingAccountId: backingAccountId ?? null,
      })),
    },
  };
}
