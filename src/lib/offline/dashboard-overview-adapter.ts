"use client";

import { useEffect, useMemo, useState } from "react";

import { loadOverviewSnapshot, type LoadedOverviewSnapshot } from "./overview-snapshot-loader";
import {
  IndexedDbOverviewSnapshotRepository,
  type OverviewSnapshotRepository,
} from "./overview-snapshot-repository";

export const DASHBOARD_OVERVIEW_SNAPSHOT_VERSION = "dashboard-overview-v2";

export function dashboardOverviewQueryEnabled(isAndroid: boolean, cacheBootstrapSettled: boolean): boolean {
  return !isAndroid || cacheBootstrapSettled;
}

type LoadDashboardOverviewOptions<T> = {
  isAndroid: boolean;
  userId: string;
  fetchOverview: () => Promise<T>;
  repository: OverviewSnapshotRepository;
  now?: () => string;
  isPayload?: (payload: unknown) => payload is T;
};

export async function loadDashboardOverview<T>(
  options: LoadDashboardOverviewOptions<T>,
): Promise<LoadedOverviewSnapshot<T>> {
  const now = options.now ?? (() => new Date().toISOString());
  if (!options.isAndroid) {
    const data = await options.fetchOverview();
    return { data, source: "server", capturedAt: now() };
  }

  return loadOverviewSnapshot({
    fetchOverview: options.fetchOverview,
    repository: options.repository,
    version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
    userId: options.userId,
    isPayload: options.isPayload ?? (isDashboardOverview as (payload: unknown) => payload is T),
    now,
  });
}

type LoadDashboardOverviewCacheOptions = {
  isAndroid: boolean;
  userId: string;
  repository: OverviewSnapshotRepository;
};

export async function loadDashboardOverviewCache(
  options: LoadDashboardOverviewCacheOptions,
): Promise<LoadedOverviewSnapshot<unknown> | undefined> {
  if (!options.isAndroid) return undefined;
  try {
    const snapshot = await options.repository.latest(DASHBOARD_OVERVIEW_SNAPSHOT_VERSION, options.userId);
    if (!snapshot || !isDashboardOverview(snapshot.payload)) return undefined;
    return { data: snapshot.payload, source: "snapshot", capturedAt: snapshot.capturedAt };
  } catch {
    return undefined;
  }
}

type DashboardOverviewQuery<T> = {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
};

const snapshotRepository = new IndexedDbOverviewSnapshotRepository();

export function useDashboardOverviewCacheBootstrap(isAndroid: boolean, userId: string) {
  const [snapshot, setSnapshot] = useState<LoadedOverviewSnapshot<unknown>>();
  const [settled, setSettled] = useState(!isAndroid);
  const [loadedForUserId, setLoadedForUserId] = useState(userId);
  const belongsToCurrentUser = loadedForUserId === userId;

  useEffect(() => {
    let cancelled = false;
    if (!isAndroid) {
      setSnapshot(undefined);
      setLoadedForUserId(userId);
      setSettled(true);
      return;
    }
    setSettled(false);
    void loadDashboardOverviewCache({ isAndroid, userId, repository: snapshotRepository }).then((result) => {
      if (!cancelled) {
        setSnapshot(result);
        setLoadedForUserId(userId);
        setSettled(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAndroid, userId]);

  const currentSnapshot = belongsToCurrentUser ? snapshot : undefined;
  const currentSettled = belongsToCurrentUser ? settled : !isAndroid;
  return {
    snapshot: currentSnapshot,
    settled: currentSettled,
    queryEnabled: dashboardOverviewQueryEnabled(isAndroid, currentSettled),
  };
}

type SnapshotRecord = Record<string, unknown>;

function isRecord(value: unknown): value is SnapshotRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || isString(value);
}

function hasStringFields(value: unknown, fields: string[]): value is SnapshotRecord {
  return isRecord(value) && fields.every((field) => isString(value[field]));
}

function isMoneyRow(value: unknown): boolean {
  return hasStringFields(value, ["currency", "amount"]);
}

function isAssignment(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.status === "no_confirmed_protection") return true;
  if (typeof value.closeMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.closeMonth)) return false;
  if (value.status === "protection_unavailable" || value.status === "missing_reference") return true;
  if (value.status !== "estimated" || !isRecord(value.deductions)) return false;
  const isAmount = (amount: unknown) => typeof amount === "string" && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(amount);
  const holds = value.deductions;
  const isSignedAmount = (amount: unknown) => amount === null || typeof amount === "string" && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(amount);
  // Older cached snapshots predate the per-envelope projection.
  if (value.budgetBuckets !== undefined && (!Array.isArray(value.budgetBuckets) ||
    !value.budgetBuckets.every((row) => hasStringFields(row, ["id", "name", "nativeCurrency", "nativeAvailable"]) &&
      isSignedAmount(row.estimatedBudgetArs) && (row.releasableArs === undefined || row.releasableArs === null || isAmount(row.releasableArs)) && (row.spendableArs === null || isAmount(row.spendableArs))))) return false;
  return ["toAssignArs", "totalSpendableArs", "missingCoverageArs", "shortfallBeforeSpendingArs"]
    .every((key) => isAmount(value[key])) &&
    ["protectedArs", "postedCardDebtArs", "confirmedCardCoverageArs", "plannedInstallmentsArs",
      "extraCardReserveArs", "contactPayablesArs", "contactOffsetReleaseArs"].every((key) => isAmount(holds[key]));
}

function isSummary(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return Array.isArray(value.totals) && value.totals.every((row) =>
    hasStringFields(row, ["currency", "real", "debt", "toAssign"]) &&
    (row.reconciliation === undefined || (hasStringFields(row.reconciliation, ["currency", "realBalance", "allocations", "toAssign", "unexplainedDifference"]) && typeof row.reconciliation.isReconciled === "boolean")),
  ) && Array.isArray(value.recoveryTotals) && value.recoveryTotals.every((row) =>
    hasStringFields(row, ["currency", "total"]) && typeof row.count === "number" && Number.isInteger(row.count) && row.count >= 0,
  ) && Array.isArray(value.reconciliationIssues) && value.reconciliationIssues.every((row) =>
    hasStringFields(row, ["currency", "unexplainedDifference"]),
  ) && Array.isArray(value.overspentBucketIds) && value.overspentBucketIds.every(isString) &&
  Array.isArray(value.recentMovements) && value.recentMovements.length <= 6 && value.recentMovements.every((row) =>
    hasStringFields(row, ["id", "type", "occurredAt"]) &&
    ["description", "currencyFrom", "currencyTo", "amountFrom", "amountTo"].every((key) => isNullableString(row[key])),
  );
}

export function isDashboardOverview(value: unknown): value is {
  accounts: unknown[];
  buckets: unknown[];
  toAssign: unknown[];
  reconciliation: unknown[];
  fxRateUsdArs: string | null;
  netWorth: unknown;
} {
  if (!isRecord(value) || (value.summary !== undefined && !isSummary(value.summary)) ||
      (value.assignment !== undefined && !isAssignment(value.assignment))) return false;
  const accounts = value.accounts;
  const buckets = value.buckets;
  const toAssign = value.toAssign;
  const reconciliation = value.reconciliation;
  const netWorth = value.netWorth;
  if (!Array.isArray(accounts) || !Array.isArray(buckets) || !Array.isArray(toAssign) || !Array.isArray(reconciliation) || !isNullableString(value.fxRateUsdArs) || !isRecord(netWorth)) return false;

  return accounts.every((account) =>
    hasStringFields(account, ["id", "name", "type", "currency", "balance"]) && isNullableString(account.paymentBucketId),
  ) && buckets.every((bucket) =>
    hasStringFields(bucket, ["id", "name", "currency", "available"]) &&
    isNullableString(bucket.monthlyTarget) &&
    isNullableString(bucket.goalTarget) &&
    typeof bucket.isPaymentBucket === "boolean",
  ) && toAssign.every(isMoneyRow) && reconciliation.every((row) =>
    hasStringFields(row, ["currency", "realBalance", "allocations", "toAssign", "unexplainedDifference"]) &&
    typeof row.isReconciled === "boolean",
  ) && ["assetsByCurrency", "cardDebtByCurrency", "contactCreditByCurrency", "contactDebtByCurrency", "legacyRecoveryByCurrency", "netWorthByCurrency"].every((field) =>
    Array.isArray(netWorth[field]) && netWorth[field].every(isMoneyRow),
  ) && isNullableString(netWorth.netWorthArs) && isNullableString(netWorth.netWorthUsd);
}

export function useDashboardOverviewSnapshot<T>(
  query: DashboardOverviewQuery<T>,
  isAndroid: boolean,
  userId: string,
  cachedSnapshot?: LoadedOverviewSnapshot<unknown>,
  cacheBootstrapSettled = true,
) {
  const serverCapturedAt = useMemo(
    () => (query.data ? new Date().toISOString() : undefined),
    [query.data],
  );
  const [fallback, setFallback] = useState<LoadedOverviewSnapshot<T>>();
  const [loadingFallback, setLoadingFallback] = useState(false);
  const [fallbackSettled, setFallbackSettled] = useState(false);

  useEffect(() => {
    if (!isAndroid || !query.data || !serverCapturedAt) return;
    void snapshotRepository
      .save({
        userId,
        version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
        capturedAt: serverCapturedAt,
        payload: query.data,
      })
      .catch(() => {
        // Snapshot storage must never prevent live dashboard data from rendering.
      });
  }, [isAndroid, query.data, serverCapturedAt, userId]);

  useEffect(() => {
    if (!isAndroid || !query.error || query.data) {
      setFallback(undefined);
      setLoadingFallback(false);
      setFallbackSettled(false);
      return;
    }

    let cancelled = false;
    setLoadingFallback(true);
    setFallbackSettled(false);
    void loadDashboardOverview({
      isAndroid,
      userId,
      fetchOverview: async () => Promise.reject(query.error),
      repository: snapshotRepository,
      isPayload: isDashboardOverview as (payload: unknown) => payload is T,
    })
      .then((result) => {
        if (!cancelled) setFallback(result);
      })
      .catch(() => {
        if (!cancelled) setFallback(undefined);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFallback(false);
          setFallbackSettled(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAndroid, query.data, query.error, userId]);

  if (query.data) {
    return {
      data: query.data,
      error: undefined,
      isLoading: query.isLoading,
      source: isAndroid ? ("server" as const) : undefined,
      capturedAt: isAndroid ? serverCapturedAt : undefined,
    };
  }

  if (cachedSnapshot) {
    return {
      data: cachedSnapshot.data as T,
      error: undefined,
      isLoading: false,
      source: cachedSnapshot.source,
      capturedAt: cachedSnapshot.capturedAt,
    };
  }

  return {
    data: fallback?.data,
    error: fallback ? undefined : query.error,
    isLoading: !cacheBootstrapSettled || query.isLoading || loadingFallback || (isAndroid && Boolean(query.error) && !fallbackSettled),
    source: fallback?.source,
    capturedAt: fallback?.capturedAt,
  };
}
