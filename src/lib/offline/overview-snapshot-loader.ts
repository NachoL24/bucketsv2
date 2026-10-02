import type { OverviewSnapshotRepository } from "./overview-snapshot-repository";

type LoadOverviewSnapshotOptions<T> = {
  fetchOverview: () => Promise<T>;
  repository: OverviewSnapshotRepository;
  version: string;
  userId: string;
  isPayload: (payload: unknown) => payload is T;
  now: () => string;
};

export type LoadedOverviewSnapshot<T> = { data: T; source: "server" | "snapshot"; capturedAt: string };

export async function loadOverviewSnapshot<T>(options: LoadOverviewSnapshotOptions<T>): Promise<LoadedOverviewSnapshot<T>> {
  let data: T;
  try {
    data = await options.fetchOverview();
  } catch (error) {
    const snapshot = await options.repository.latest(options.version, options.userId);
    if (!snapshot || !options.isPayload(snapshot.payload)) throw error;
    return { data: snapshot.payload, source: "snapshot", capturedAt: snapshot.capturedAt };
  }
  const capturedAt = options.now();
  try {
    await options.repository.save({ userId: options.userId, version: options.version, capturedAt, payload: data });
  } catch {
    // A cache failure must never hide a canonical server response.
  }
  return { data, source: "server", capturedAt };
}
