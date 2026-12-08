import type { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { applyBudgetMonthCloseOffsets, readBudgetMonthCloseOffsets } from "./budget-month-close-balances";
import { summarizeBudgetCloseCardActivity } from "./budget-close-card-activity";
import { money } from "@/lib/money";
import { possiblePriorDeficitFunding } from "./historical-envelope-opening";
import { accountBalance, bucketSliceEffects, combineSlices, hasCategorySliceBreakdown, isCreditBudgetEffect, LEG_SELECT, toLeg, type MovementLeg } from "./balances";

type AccountRow = { id: string; name: string; currency: string; type: string; paymentBucketId: string | null; createdAt: Date };
type EnvelopeRow = { id: string; name: string; currency: string };
type DatedLeg = MovementLeg & { occurredAt: Date };
type FundingRow = {
  bucketId: string; sourceCurrency: string; periodStart: Date; allocated: { toString(): string };
};

const maxLegs = 20_000;
const maxPeriods = 10_000;
const maxEntities = 500;
const nativeSlices = ({ firm, reserves }: ReturnType<typeof combineSlices>) => ({
  firm: firm.toFixed(),
  reserves: Object.fromEntries(Object.entries(reserves).filter(([, amount]) => !amount.isZero())
    .sort(([left], [right]) => left.localeCompare(right)).map(([currency, amount]) => [currency, amount.toFixed()])),
});

export function reconstructCurrentLedgerAtClose(input: {
  start: Date; cutoff: Date; followingEnd: Date; asOf: Date;
  periodStart: Date; followingPeriodStart: Date;
  legs: DatedLeg[]; periods: FundingRow[]; accounts: AccountRow[]; envelopes: EnvelopeRow[];
  closeOffsets?: Awaited<ReturnType<typeof readBudgetMonthCloseOffsets>>;
  nativeCashOffsets?: Awaited<ReturnType<typeof readBudgetMonthCloseOffsets>>;
}) {
  const visible = input.legs.filter(({ occurredAt }) => occurredAt < input.followingEnd && occurredAt <= input.asOf);
  const opening = visible.filter(({ occurredAt }) => occurredAt < input.start);
  const closing = visible.filter(({ occurredAt }) => occurredAt < input.cutoff);
  const settledClosing = closing.filter(leg => !isCreditBudgetEffect(leg));
  const following = visible.filter(({ occurredAt }) => occurredAt >= input.cutoff);
  const touchedByCutoff = new Set(closing.flatMap(({ accountFromId, accountToId }) =>
    [accountFromId, accountToId].filter((id): id is string => id !== null)));
  const paymentEnvelopeIds = new Set(input.accounts.flatMap((account) => account.paymentBucketId ? [account.paymentBucketId] : []));
  const coverageBySource = new Map<string, DatedLeg[]>();
  for (const leg of following) {
    if (!leg.bucketId || !leg.bucketToId || !paymentEnvelopeIds.has(leg.bucketToId) || !isCreditBudgetEffect(leg)) continue;
    const source = coverageBySource.get(leg.bucketId);
    if (source) source.push(leg);
    else coverageBySource.set(leg.bucketId, [leg]);
  }
  return {
    basis: "current_records_by_occurrence_not_a_frozen_snapshot" as const,
    reconciled: false as const,
    canApply: false as const,
    accounts: input.accounts.map(({ id, name, currency, type, createdAt }) => ({
      id, name, currency, type,
      // A newly created account can still contain imported movements dated before the cut.
      relevantAtCutoff: createdAt < input.cutoff || touchedByCutoff.has(id),
      openingLedger: accountBalance(opening, id).toFixed(),
      closingLedger: accountBalance(closing, id).toFixed(),
      followingMonthLedgerDelta: accountBalance(following, id).toFixed(),
    })),
    envelopes: input.envelopes.map(({ id, name, currency }) => {
      const periods = input.periods.filter((row) => row.bucketId === id);
      const offsets = paymentEnvelopeIds.has(id) ? [] : input.closeOffsets?.get(id) ?? [];
      const effectsAt = (legs: DatedLeg[], eligible: typeof offsets) =>
        applyBudgetMonthCloseOffsets(bucketSliceEffects(legs, id, currency), currency, eligible);
      const closingSlices = combineSlices(currency, periods.filter((row) => row.periodStart < input.followingPeriodStart),
        effectsAt(closing, offsets.filter((row) => row.cutoff < input.cutoff)));
      const cashAtClose = (input.nativeCashOffsets?.get(id) ?? []).filter(row => row.cutoff < input.cutoff);
      const closingSettledLedger = nativeSlices(combineSlices(currency, periods.filter(row => row.periodStart < input.followingPeriodStart),
        applyBudgetMonthCloseOffsets(bucketSliceEffects(settledClosing, id, currency), currency, cashAtClose)));
      const followingPeriods = periods.filter((row) => row.periodStart.getTime() === input.followingPeriodStart.getTime());
      const closingLedger = nativeSlices(closingSlices);
      const followingMonthAllocations = nativeSlices(combineSlices(currency, followingPeriods, bucketSliceEffects([], id, currency)));
      const ambiguousFunding = possiblePriorDeficitFunding(closingLedger, followingMonthAllocations) !== null;
      // Monthly allocations do not establish the balance at each charge.
      // Check original coverage legs rather than the net after credits or allocations.
      const carryRiskPaymentEnvelopeIds = [...new Set((coverageBySource.get(id) ?? []).flatMap((leg) => {
        const marked = hasCategorySliceBreakdown(leg);
        const firmCovered = marked ? (leg.bucketCoveredDelta ?? leg.bucketDelta) : leg.amountTo;
        const hasCoverage = (value: MovementLeg["amountFrom"]) => value != null && !money(String(value)).isZero();
        const firmAtRisk = closingSlices.firm.gt(0) && hasCoverage(firmCovered);
        const reserveAtRisk = marked && leg.reserveCurrency && closingSlices.reserves[leg.reserveCurrency]?.gt(0)
          && hasCoverage(leg.reserveDelta);
        // Even a previously uncovered charge can change coverage if this was new money.
        return (ambiguousFunding || firmAtRisk || reserveAtRisk) && leg.bucketToId ? [leg.bucketToId] : [];
      }))].sort();
      const followingEffects = effectsAt(following, offsets.filter(row => row.kind === "restart" && row.cutoff >= input.cutoff && row.cutoff < input.followingEnd));
      return {
        id, name, currency, paymentEnvelope: paymentEnvelopeIds.has(id),
        openingLedger: nativeSlices(combineSlices(currency, periods.filter((row) => row.periodStart < input.periodStart),
          effectsAt(opening, offsets.filter((row) => row.cutoff <= input.start)))),
        closingLedger, closingSettledLedger,
        carryRiskPaymentEnvelopeIds,
        followingMonthMovementDelta: nativeSlices(followingEffects),
        followingMonthAllocations,
        followingMonthWithAllocations: nativeSlices(combineSlices(currency, followingPeriods, followingEffects)),
      };
    }),
    limitations: [
      "Balances are derived from current ledger records; no independently reconciled opening amounts are assumed.",
      "Funding periods and movement corrections are mutable; this is not a record of what was known on the cutoff date.",
      "No current FX is used to value historical balances. Foreign slices remain in their source currency.",
      "Card balances include only posted ledger charges and payments. Future installments, protected cash and contact obligations have not been historically reconciled.",
      "Following-month allocations are shown separately from movement deltas; monthly rows do not identify why funds were assigned. No envelope reset or balance mutation is performed.",
    ],
  };
}

export async function readBudgetCloseReconstruction(
  tx: Prisma.TransactionClient, userId: string, boundaries: {
    start: Date; cutoff: Date; followingEnd: Date; asOf: Date; month: string; nextMonth: string;
  },
) {
  // periodStart is a DATE label, unlike the UTC timestamps used for movement boundaries.
  const periodStart = new Date(`${boundaries.month}-01T00:00:00.000Z`);
  const followingPeriodStart = new Date(`${boundaries.nextMonth}-01T00:00:00.000Z`);
  const [legs, periods, accounts, envelopes, closeOffsets, nativeCashOffsets] = await Promise.all([
    tx.movement.findMany({
      where: { userId, occurredAt: { lt: boundaries.followingEnd, lte: boundaries.asOf } },
      select: { ...LEG_SELECT, occurredAt: true, cardStatementEntry: {
        select: { kind: true, amountApplied: true, statement: {
          select: { id: true, accountId: true, closedOn: true, dueOn: true },
        } },
      } }, take: maxLegs + 1,
    }),
    tx.bucketPeriod.findMany({
      where: { bucket: { userId }, periodStart: { lte: followingPeriodStart } },
      select: { bucketId: true, periodStart: true, sourceCurrency: true, allocated: true }, take: maxPeriods + 1,
    }),
    // Include currently archived entities so they don't erase historical balances.
    tx.account.findMany({ where: { userId, createdAt: { lte: boundaries.asOf } },
      select: { id: true, name: true, type: true, currency: true, paymentBucketId: true, createdAt: true },
      orderBy: { id: "asc" }, take: maxEntities + 1 }),
    tx.bucket.findMany({ where: { userId, createdAt: { lte: boundaries.asOf } },
      select: { id: true, name: true, currency: true }, orderBy: { id: "asc" }, take: maxEntities + 1 }),
    readBudgetMonthCloseOffsets(tx, userId, boundaries.asOf),
    readBudgetMonthCloseOffsets(tx, userId, boundaries.asOf, "nativeCashOffsets"),
  ]);
  if (legs.length > maxLegs || periods.length > maxPeriods || accounts.length > maxEntities || envelopes.length > maxEntities) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El historial supera el límite del diagnóstico; no se devolvieron saldos incompletos." });
  }
  return {
    ...reconstructCurrentLedgerAtClose({ ...boundaries, periodStart, followingPeriodStart, periods, accounts, envelopes, closeOffsets, nativeCashOffsets,
      legs: legs.map((row) => ({ ...toLeg(row), occurredAt: row.occurredAt })),
    }),
    cardActivity: summarizeBudgetCloseCardActivity({ ...boundaries, movements: legs, accounts }),
  };
}
