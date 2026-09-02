export type OfflineSubmitContext = {
  isCapacitor: boolean;
  online: boolean;
  message: string;
};

const NETWORK_ERROR = /failed to fetch|network|networkerror|offline|load failed|fetch failed/i;

export function shouldQueueOffline(context: OfflineSubmitContext): boolean {
  if (!context.isCapacitor) return false;
  return !context.online || NETWORK_ERROR.test(context.message);
}

export function isCapacitorClient(): boolean {
  return typeof window !== "undefined" &&
    Boolean((window as Window & { Capacitor?: unknown }).Capacitor);
}
