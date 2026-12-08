import Decimal from "decimal.js";
import { money } from "@/lib/money";
import type { projectHistoricalEnvelopeOpening } from "./historical-envelope-opening";

type Projection = ReturnType<typeof projectHistoricalEnvelopeOpening>;
type NativeSlice = { bucketId: string; currency: string; amount: string };
type CloseBlocker = { bucketId: string; reason: "card_coverage" | "prior_deficit_funding" };

/** Read-only what-if: leave recorded card coverage in place. These offsets
 * are never the offsets used to confirm an unresolved historical close. */
export function planRecordedCoverageScenario(projection: Projection, useMaxPriorCompensation: boolean): NativeSlice[] {
  return projection.envelopes.flatMap(row => {
    if (row.policy !== "ordinary") return [];
    const { currency, closingLedger } = row;
    const compensation = useMaxPriorCompensation ? row.priorDeficitFunding?.candidate : null;
    const firm = money(closingLedger.firm).negated().minus(compensation?.firm ?? 0);
    return [
      { bucketId: row.id, currency, amount: firm.toFixed() },
      ...Object.entries(closingLedger.reserves).map(([source, amount]) => ({
        bucketId: row.id, currency: source, amount: money(amount).negated().minus(compensation?.reserves[source] ?? 0).toFixed(),
      })),
    ].filter(({ amount }) => !money(amount).isZero());
  });
}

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


/** Native cash has always excluded credit expense effects. A genuine surplus
 * can return to native unassigned cash, but clearing an uncovered card
 * deficit must not lower cash available a second time. */
export function planNativeCashCloseOffsets(
  offsets: NativeSlice[],
  envelopes: readonly { id: string; currency: string; closingSettledLedger: { firm: string; reserves: Record<string, string> } }[],
) {
  const byId = new Map(envelopes.map(row => [row.id, row]));
  return offsets.flatMap(offset => {
    const row = byId.get(offset.bucketId);
    if (!row) throw new Error("A monthly close offset must belong to a reconstructed envelope.");
    const settled = money(offset.currency === row.currency ? row.closingSettledLedger.firm : row.closingSettledLedger.reserves[offset.currency] ?? "0");
    const delta = money(offset.amount);
    const settledOffset = delta.gt(0) ? Decimal.min(delta, Decimal.max(0, settled.neg())) : delta;
    return settledOffset.isZero() ? [] : [{ ...offset, amount: settledOffset.toFixed() }];
  });
}
