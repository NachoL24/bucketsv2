import { money } from "@/lib/money";

type Slices = { firm: string; reserves: Record<string, string> };
type Envelope = {
  id: string; name: string; currency: string; paymentEnvelope: boolean;
  closingLedger: Slices; followingMonthWithAllocations: Slices;
};
const zero = (): Slices => ({ firm: "0", reserves: {} });
const onlySign = ({ firm, reserves }: Slices, positive: boolean): Slices => {
  const keep = (value: string) => positive ? money(value).gt(0) : money(value).lt(0);
  return { firm: keep(firm) ? firm : "0", reserves: Object.fromEntries(Object.entries(reserves).filter(([, value]) => keep(value))) };
};
/** A per-slice simulation, not a reconciled snapshot or a valuation of total available money. */
export function projectHistoricalEnvelopeOpening(envelopes: Envelope[], protectedBucketIds: string[]) {
  const protectedIds = new Set(protectedBucketIds);
  return {
    canApply: false as const,
    basis: "conditional_existing_ledger_projection" as const,
    envelopes: envelopes.map((envelope) => {
      const { id, name, currency, closingLedger, followingMonthWithAllocations } = envelope;
      const policy = envelope.paymentEnvelope ? "payment_reserve" as const
        : protectedIds.has(id) ? "protected" as const : "ordinary" as const;
      if (policy !== "ordinary") return { id, name, currency, policy, closingLedger, followingMonthWithAllocations,
        opening: null, positiveReleased: null, negativeStayed: null, afterFollowingActivity: null };
      return { id, name, currency, policy, closingLedger, followingMonthWithAllocations,
        opening: zero(), positiveReleased: onlySign(closingLedger, true), negativeStayed: onlySign(closingLedger, false),
        afterFollowingActivity: followingMonthWithAllocations };
    }),
  };
}
