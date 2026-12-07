import { money } from "@/lib/money";

type Slices = { firm: string; reserves: Record<string, string> };
type Envelope = {
  id: string; name: string; currency: string; paymentEnvelope: boolean;
  closingLedger: Slices; followingMonthAllocations: Slices; followingMonthWithAllocations: Slices;
  carryRiskPaymentEnvelopeIds: string[];
};
const zero = (): Slices => ({ firm: "0", reserves: {} });
const onlySign = ({ firm, reserves }: Slices, positive: boolean): Slices => {
  const keep = (value: string) => positive ? money(value).gt(0) : money(value).lt(0);
  return { firm: keep(firm) ? firm : "0", reserves: Object.fromEntries(Object.entries(reserves).filter(([, value]) => keep(value))) };
};
// Exact native-currency matches are candidates, not proof of intent.
const matchDeficit = (closing: string, allocated: string) =>
  money(allocated).gt(0) && money(closing).plus(money(allocated)).isZero();
function possiblePriorDeficitFunding(closing: Slices, allocated: Slices) {
  const firm = matchDeficit(closing.firm, allocated.firm) ? allocated.firm : "0";
  const reserves = Object.fromEntries(Object.entries(allocated.reserves)
    .filter(([currency, amount]) => matchDeficit(closing.reserves[currency] ?? "0", amount)));
  return firm === "0" && Object.keys(reserves).length === 0 ? null : { firm, reserves };
}
function subtractFunding(value: Slices, funding: Slices): Slices {
  const currencies = new Set([...Object.keys(value.reserves), ...Object.keys(funding.reserves)]);
  const reserves = Object.fromEntries([...currencies].sort().flatMap(currency => {
    const amount = money(value.reserves[currency] ?? "0").minus(money(funding.reserves[currency] ?? "0"));
    return amount.isZero() ? [] : [[currency, amount.toFixed()]];
  }));
  return { firm: money(value.firm).minus(money(funding.firm)).toFixed(), reserves };
}
/** A per-slice simulation, not a reconciled snapshot or a valuation of total available money. */
export function projectHistoricalEnvelopeOpening(envelopes: Envelope[], protectedBucketIds: string[]) {
  const protectedIds = new Set(protectedBucketIds);
  const affected = new Set<string>();
  for (const row of envelopes) {
    if (row.paymentEnvelope || protectedIds.has(row.id) || row.carryRiskPaymentEnvelopeIds.length === 0) continue;
    affected.add(row.id);
    for (const paymentId of row.carryRiskPaymentEnvelopeIds) affected.add(paymentId);
  }
  return {
    canApply: false as const,
    basis: "conditional_existing_ledger_projection" as const,
    envelopes: envelopes.map((envelope) => {
      const { id, name, currency, closingLedger, followingMonthAllocations, followingMonthWithAllocations } = envelope;
      const policy = envelope.paymentEnvelope ? "payment_reserve" as const
        : protectedIds.has(id) ? "protected" as const : "ordinary" as const;
      const needsCoverageRecalculation = affected.has(id);
      if (policy !== "ordinary") return { id, name, currency, policy, closingLedger, needsCoverageRecalculation,
        opening: null, positiveReleased: null, negativeStayed: null, afterFollowingActivity: null, priorDeficitFunding: null };
      const candidate = possiblePriorDeficitFunding(closingLedger, followingMonthAllocations);
      const priorDeficitFunding = candidate ? {
        basis: "exact_native_amount_match_needs_confirmation" as const,
        candidate,
        ifNewFunding: needsCoverageRecalculation ? null : followingMonthWithAllocations,
        ifPriorDeficitCompensation: needsCoverageRecalculation ? null : subtractFunding(followingMonthWithAllocations, candidate),
      } : null;
      return { id, name, currency, policy, closingLedger, needsCoverageRecalculation, priorDeficitFunding,
        opening: zero(), positiveReleased: onlySign(closingLedger, true), negativeStayed: onlySign(closingLedger, false),
        afterFollowingActivity: needsCoverageRecalculation || candidate ? null : followingMonthWithAllocations };
    }),
  };
}
