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
  if (typeof window === "undefined") return false;
  const platform = (window as Window & {
    Capacitor?: { getPlatform?: () => string };
  }).Capacitor?.getPlatform?.();
  // Importing @capacitor/core also installs a browser shim on window.
  return platform === "android" || platform === "ios";
}

export function isCapacitorAndroidClient(): boolean {
  if (typeof window === "undefined") return false;
  const capacitor = (window as Window & {
    Capacitor?: { getPlatform?: () => string };
  }).Capacitor;
  return capacitor?.getPlatform?.() === "android";
}
