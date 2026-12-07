import Decimal from "decimal.js";

import { fxConvert, money, sum } from "@/lib/money";
import type { ContactBudgetPosition } from "./contact-wealth";
import type { summarizeSpendableBudget } from "./spendable-budget";

type CurrentBudget = ReturnType<typeof summarizeSpendableBudget>;
type ConfirmedReceipt = { recoveryId: string; amount: string; currency: "ARS" | "USD"; receivedBy: string };

function positive(value: Decimal) {
  return Decimal.max(0, value);
}

export function projectBudgetReimbursements(
  current: CurrentBudget, receipts: ConfirmedReceipt[], horizon: string,
  projectedContactPositions?: ContactBudgetPosition[] | null,
) {
  const added = receipts.filter((row) => row.receivedBy <= horizon);
  const excluded = receipts.filter((row) => row.receivedBy > horizon);
  const rate = current.estimate.referenceArsPerUsd;
  const incomplete = current.totalSpendableArs === null || current.shortfallBeforeSpendingArs === null ||
    current.toAssignArs === null || current.missingCoverageArs === null || (!rate && added.some((row) => row.currency === "USD"));
  const valuation = (row: Pick<ConfirmedReceipt, "amount" | "currency">) =>
    row.currency === "ARS" ? money(row.amount) : fxConvert(money(row.amount), row.currency, "ARS", money(rate!));
  const receiptsArs = added.length === 0 ? money("0") : incomplete ? null : sum(added.map(valuation));
  const signedBefore = incomplete ? null : money(current.totalSpendableArs!).minus(current.shortfallBeforeSpendingArs!);
  // Recover the existing plan from its reconciliation identity. In particular,
  // an uncovered plan must not disappear when current "Para asignar" is zero.
  const planned = incomplete ? null : money(current.totalSpendableArs!).minus(current.toAssignArs!).plus(current.missingCoverageArs!);
  const additionalContactReserve = (() => {
    if (projectedContactPositions === undefined) return money("0"); // Aggregate legacy snapshots have no person-level provenance.
    if (projectedContactPositions === null || incomplete || current.deductions.contactPayablesArs === null) return null;
    if (!rate && projectedContactPositions.some((row) => row.currency === "USD" && money(row.netPayable).gt(0))) return null;
    const projected = sum(projectedContactPositions
      .filter((row) => money(row.netPayable).gt(0))
      .map((row) => valuation({ amount: row.netPayable, currency: row.currency })));
    return positive(projected.minus(current.deductions.contactPayablesArs));
  })();
  const after = signedBefore === null || receiptsArs === null || additionalContactReserve === null
    ? null : signedBefore.plus(receiptsArs).minus(additionalContactReserve);
  const spendable = after === null ? null : positive(after);

  return {
    mode: "read_only" as const,
    currency: current.currency,
    horizon,
    estimate: current.estimate,
    today: {
      totalSpendableArs: current.totalSpendableArs, toAssignArs: current.toAssignArs,
      planCoverageGapArs: current.missingCoverageArs, obligationShortfallArs: current.shortfallBeforeSpendingArs,
    },
    projection: {
      confirmedReceiptsArs: receiptsArs?.toString() ?? null,
      additionalContactReserveArs: additionalContactReserve?.toString() ?? null,
      totalSpendableArs: spendable?.toString() ?? null,
      toAssignArs: spendable === null || planned === null ? null : positive(spendable.minus(planned)).toString(),
      planCoverageGapArs: spendable === null || planned === null ? null : positive(planned.minus(spendable)).toString(),
      obligationShortfallArs: after === null ? null : positive(after.negated()).toString(),
    },
    included: added, excludedAfterHorizon: excluded,
    caveats: [
      "Only explicitly confirmed open reimbursements are included. They are not cash today.",
      "Scenario assumes those receipts enter operating cash by the chosen date and recalculates outstanding contact payables, with no other changes in exchange rate, obligations or allocations.",
      ...(projectedContactPositions === null ? ["Projection withheld because the contact or currency of a confirmed receipt could not be verified."] : []),
      "This is not a statement, payment, budget close, or a forecast of other income and bills.",
    ],
  };
}
