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

export type CloseFundingDecision = { bucketId: string; use: "new_funding" | "prior_deficit" };

function subtractNativeSlices(base: NativeSlice[], released: NativeSlice[]) {
  const rows = new Map<string, NativeSlice>();
  for (const row of base) rows.set(`${row.bucketId}:${row.currency}`, row);
  for (const row of released) {
    const key = `${row.bucketId}:${row.currency}`;
    rows.set(key, { ...row, amount: money(rows.get(key)?.amount ?? 0).minus(row.amount).toFixed() });
  }
  return [...rows.values()].filter(row => !money(row.amount).isZero()).sort((a, b) =>
    a.bucketId.localeCompare(b.bucketId) || a.currency.localeCompare(b.currency));
}

/** Interpret the next month's existing allocations without altering the original
 * payments or card coverage. Historical cash and posted credit were distinct;
 * first cap the historical cash reversal, then release actual period funding. */
export function resolveCloseFunding(
  projection: Projection,
  settled: Parameters<typeof planNativeCashCloseOffsets>[1],
  choices: CloseFundingDecision[],
  preservePostedCardCoverage: boolean,
) {
  const unresolved = planBudgetMonthCloseOffsets(projection).blockers;
  const ambiguousIds = new Set(unresolved.filter(row => row.reason === "prior_deficit_funding").map(row => row.bucketId));
  const choiceById = new Map(choices.map(choice => [choice.bucketId, choice.use]));
  if (choiceById.size !== choices.length || choices.some(choice => !ambiguousIds.has(choice.bucketId))) return null;
  const blockers = unresolved.filter(row => row.reason === "prior_deficit_funding"
    ? !choiceById.has(row.bucketId) : !preservePostedCardCoverage);
  if (blockers.length) return { blockers, offsets: [], nativeCashOffsets: [], releasedFunding: [] };
  return { blockers, ...planCloseFundingScenario(projection, settled,
    new Set(choices.filter(choice => choice.use === "prior_deficit").map(choice => choice.bucketId))) };
}

export function planCloseFundingScenario(
  projection: Projection,
  settled: Parameters<typeof planNativeCashCloseOffsets>[1],
  priorDeficitIds: ReadonlySet<string>,
) {
  const releasedFunding = projection.envelopes.flatMap(row => {
    const amount = row.priorDeficitFunding?.candidate;
    if (row.policy !== "ordinary" || !amount || !priorDeficitIds.has(row.id)) return [];
    return [[row.currency, amount.firm], ...Object.entries(amount.reserves)].flatMap(([currency, value]) =>
      money(value).gt(0) ? [{ bucketId: row.id, currency, amount: value }] : []);
  });
  const base = planRecordedCoverageScenario(projection, false);
  return {
    offsets: subtractNativeSlices(base, releasedFunding),
    nativeCashOffsets: subtractNativeSlices(planNativeCashCloseOffsets(base, settled), releasedFunding),
    releasedFunding,
  };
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
