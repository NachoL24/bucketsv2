"use client";

import { useEffect, useMemo, useState } from "react";

import { loadOverviewSnapshot, type LoadedOverviewSnapshot } from "./overview-snapshot-loader";
import {
  IndexedDbOverviewSnapshotRepository,
  type OverviewSnapshotRepository,
} from "./overview-snapshot-repository";

export const DASHBOARD_OVERVIEW_SNAPSHOT_VERSION = "dashboard-overview-v1";

type LoadDashboardOverviewOptions<T> = {
  isAndroid: boolean;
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
    isPayload: options.isPayload ?? ((payload: unknown): payload is T => {
      void payload;
      return true;
    }),
    now,
  });
}

type DashboardOverviewQuery<T> = {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
};

const snapshotRepository = new IndexedDbOverviewSnapshotRepository();

function isDashboardOverview(value: unknown): value is { accounts: unknown[]; buckets: unknown[]; toAssign: unknown[]; netWorth: unknown } {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return Array.isArray(candidate.accounts) && Array.isArray(candidate.buckets) && Array.isArray(candidate.toAssign) && candidate.netWorth !== undefined;
}

export function useDashboardOverviewSnapshot<T>(
  query: DashboardOverviewQuery<T>,
  isAndroid: boolean,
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
        version: DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,
        capturedAt: serverCapturedAt,
        payload: query.data,
      })
      .catch(() => {
        // Snapshot storage must never prevent live dashboard data from rendering.
      });
  }, [isAndroid, query.data, serverCapturedAt]);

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
  }, [isAndroid, query.data, query.error]);

  if (query.data) {
    return {
      data: query.data,
      error: undefined,
      isLoading: query.isLoading,
      source: isAndroid ? ("server" as const) : undefined,
      capturedAt: isAndroid ? serverCapturedAt : undefined,
    };
  }

  return {
    data: fallback?.data,
    error: fallback ? undefined : query.error,
    isLoading: query.isLoading || loadingFallback || (isAndroid && Boolean(query.error) && !fallbackSettled),
    source: fallback?.source,
    capturedAt: fallback?.capturedAt,
  };
}
