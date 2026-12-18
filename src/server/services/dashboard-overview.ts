import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { readBudgetInputs } from "../mcp/spendable-budget";
import { budgetCloseProtectionInput } from "../features/budget-close-contracts";
import { budgetMonthCloseFormat } from "./budget-month-close-confirmation";
import { overlayFixedBudgetFunding } from "./fixed-budget-funding";
import { getOverview } from "./overview";
import { calculateWealth, readWealthFromOverview } from "./wealth";
import { summarizeSpendableBudget } from "./spendable-budget";

const receiptProtection = budgetCloseProtectionInput.extend({
  protectedBuckets: z.array(z.object({
    bucketId: z.string().uuid(),
    backingAccountId: z.string().uuid().nullish().transform((id) => id ?? undefined),
  }).strict()).max(100),
}).strip();

type Close = { month: string; formatVersion: number; snapshot: unknown };
type Calculation = Parameters<typeof summarizeSpendableBudget>;
type BudgetInputs = { planned: Calculation[1]; confirmedCards: Calculation[3]; contactOffsets: Calculation[4] };

export function projectDashboardAssignment(overview: Calculation[0], close: Close, inputs: BudgetInputs) {
  const protection = receiptProtection.safeParse(close.snapshot);
  if (close.formatVersion !== budgetMonthCloseFormat || !protection.success) {
    return { status: "protection_unavailable", closeMonth: close.month } as const;
  }
  const { protectedAccountIds, protectedBuckets } = protection.data;
  const accounts = new Set(overview.accounts.filter((row) => row.type !== "credit_card").map(({ id }) => id));
  const buckets = new Set(overview.buckets.filter((row) => !row.isPaymentBucket).map(({ id }) => id));
  const protectedAccounts = new Set(protectedAccountIds);
  if (protectedAccounts.size !== protectedAccountIds.length ||
      new Set(protectedBuckets.map(({ bucketId }) => bucketId)).size !== protectedBuckets.length ||
      protectedAccountIds.some((id) => !accounts.has(id)) ||
      protectedBuckets.some(({ bucketId, backingAccountId }) => !buckets.has(bucketId) ||
        (backingAccountId !== undefined && !protectedAccounts.has(backingAccountId)))) {
    return { status: "protection_unavailable", closeMonth: close.month } as const;
  }

  const projection = summarizeSpendableBudget(overview, inputs.planned, protection.data, inputs.confirmedCards, inputs.contactOffsets);
  if (projection.toAssignArs === null) return { status: "missing_reference", closeMonth: close.month } as const;
  return {
    status: "estimated",
    closeMonth: close.month,
    toAssignArs: projection.toAssignArs,
    totalSpendableArs: projection.totalSpendableArs,
    missingCoverageArs: projection.missingCoverageArs,
    shortfallBeforeSpendingArs: projection.shortfallBeforeSpendingArs,
    deductions: projection.deductions,
  } as const;
}

/** One read-only snapshot for the authenticated web and Android dashboards.
 * Drafts do not authorize protections; an unknown choice is not an empty choice. */
export function getDashboardOverview(db: PrismaClient, userId: string, asOf = new Date()) {
  return db.$transaction(async (tx) => {
    const close = await tx.budgetMonthClose.findFirst({
      where: { userId, cutoff: { lte: asOf }, confirmedAt: { lte: asOf } },
      orderBy: [{ cutoff: "desc" }, { confirmedAt: "desc" }, { month: "desc" }],
      select: { month: true, formatVersion: true, snapshot: true },
    });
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
