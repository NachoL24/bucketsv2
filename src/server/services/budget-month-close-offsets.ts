import { money } from "@/lib/money";
import type { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";

type Projection = ReturnType<typeof projectHistoricalEnvelopeOpening>;
type NativeSlice = { bucketId: string; currency: string; amount: string };
type CloseBlocker = { bucketId: string; reason: "card_coverage" | "prior_deficit_funding" };

export function planBudgetMonthCloseOffsets(projection: Projection) {
  const blockers: CloseBlocker[] = [];
  const offsets: NativeSlice[] = [];
  for (const envelope of projection.envelopes) {
    if (envelope.needsCoverageRecalculation) {
      blockers.push({ bucketId: envelope.id, reason: "card_coverage" });
    }
    if (envelope.policy !== "ordinary") continue;
    if (envelope.priorDeficitFunding) {
      blockers.push({ bucketId: envelope.id, reason: "prior_deficit_funding" });
    }
    const { firm, reserves } = envelope.closingLedger;
    for (const [currency, amount] of [[envelope.currency, firm], ...Object.entries(reserves)]) {
      const delta = money(amount).negated();
      if (!delta.isZero()) offsets.push({ bucketId: envelope.id, currency, amount: delta.toFixed() });
    }
  }
  // Block the whole operation rather than resetting some envelopes and
  // silently leaving the remainder inconsistent with the confirmed preview.
  return {
    blockers: blockers.sort((a, b) => a.bucketId.localeCompare(b.bucketId) || a.reason.localeCompare(b.reason)),
    offsets: blockers.length ? [] : offsets.sort((a, b) =>
      a.bucketId.localeCompare(b.bucketId) || a.currency.localeCompare(b.currency)),
  };
}
