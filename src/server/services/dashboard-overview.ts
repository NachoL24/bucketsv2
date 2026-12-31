import type { PrismaClient } from "@prisma/client";
import { readBudgetInputs } from "../mcp/spendable-budget";
import { overlayFixedBudgetFunding } from "./fixed-budget-funding";
import { getOverview } from "./overview";
import { bucketDetailForUser } from "./details";
import { calculateWealth, readWealthFromOverview } from "./wealth";
import { summarizeSpendableBudget } from "./spendable-budget";

import { confirmedBudgetProtection, readLatestBudgetClose } from "./confirmed-budget-protection";

type Close = { month: string; formatVersion: number; snapshot: unknown };
type Calculation = Parameters<typeof summarizeSpendableBudget>;
type BudgetInputs = { planned: Calculation[1]; confirmedCards: Calculation[3]; contactOffsets: Calculation[4] };

export function projectDashboardAssignment(overview: Calculation[0], close: Close, inputs: BudgetInputs) {
  const protection = confirmedBudgetProtection(overview, close);
  if (!protection) return { status: "protection_unavailable", closeMonth: close.month } as const;
  const projection = summarizeSpendableBudget(overview, inputs.planned, protection, inputs.confirmedCards, inputs.contactOffsets);
  if (projection.toAssignArs === null) return { status: "missing_reference", closeMonth: close.month } as const;
  return {
    status: "estimated",
    closeMonth: close.month,
    toAssignArs: projection.toAssignArs,
    totalSpendableArs: projection.totalSpendableArs,
    missingCoverageArs: projection.missingCoverageArs,
    shortfallBeforeSpendingArs: projection.shortfallBeforeSpendingArs,
    deductions: projection.deductions,
    budgetBuckets: projection.buckets,
  } as const;
}

/** One read-only snapshot for the authenticated web and Android dashboards.
 * Drafts do not authorize protections; an unknown choice is not an empty choice. */
export function getDashboardOverview(db: PrismaClient, userId: string, asOf = new Date()) {
  return db.$transaction(async (tx) => {
    const close = await readLatestBudgetClose(tx, userId, asOf);
    const inputs = close ? await readBudgetInputs(tx, userId, [], true, asOf) : null;
    const overview = inputs?.overview ?? await getOverview(tx, userId, { asOf });
    const { rows, totalArs, totalUsd } = await readWealthFromOverview(tx, userId, overview);
    const accountsByCurrency = overview.netWorth.assetsByCurrency;
    const accountsArs = calculateWealth(accountsByCurrency, [], [], overview.fxRateUsdArs).totalArs;
    const balanceSheet = { rows, totalArs, totalUsd, accountsByCurrency, accountsArs };
    const assignment = close && inputs
      ? projectDashboardAssignment(await overlayFixedBudgetFunding(tx, userId, overview, asOf), close, inputs)
      : { status: "no_confirmed_protection" } as const;
    return { ...overview, assignment, balanceSheet };
  }, { isolationLevel: "RepeatableRead" });
}

export type DashboardAssignment = Awaited<ReturnType<typeof getDashboardOverview>>["assignment"];

export type DashboardBalanceSheet = Awaited<ReturnType<typeof getDashboardOverview>>["balanceSheet"];

/** Native ledger and projected budget are separate. The detail is refreshed on
 * both web and Android after assignment, without changing native balances. */
export async function getDashboardBucketDetail(db: PrismaClient, userId: string, id: string) {
  const detail = await bucketDetailForUser(db, userId, id);
  if (detail.isPaymentBucket) return { ...detail, budgetAssignment: null };
  const { assignment } = await getDashboardOverview(db, userId);
  return { ...detail, budgetAssignment: assignment };
}
