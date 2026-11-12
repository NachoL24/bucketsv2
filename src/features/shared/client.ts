import type { FeatureHandlers } from "@/server/features/registry";

/** Preserve a definite server rejection separately from an uncertain transport failure. */
export class FeatureRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "FeatureRequestError";
  }
}

export type FeatureClient = {
  [K in keyof FeatureHandlers]: (
    input: unknown,
  ) => Promise<Awaited<ReturnType<FeatureHandlers[K]>>>;
};
export function createFeatureClient(
  connection?: (
    refresh?: boolean,
  ) => Promise<{ baseUrl: string; accessToken: string }>,
): FeatureClient {
  return new Proxy({} as FeatureClient, {
    get:
      (_target, operation: string) =>
      async (input: unknown = {}) => {
        const body = JSON.stringify({ operation, input });
        const send = async (refresh = false) => {
          const remote = connection ? await connection(refresh) : null;
          return fetch(`${remote?.baseUrl ?? ""}/api/features`, {
            method: "POST",
            credentials: remote ? "omit" : "same-origin",
            headers: {
              "Content-Type": "application/json",
              ...(remote
                ? { Authorization: `Bearer ${remote.accessToken}` }
                : {}),
            },
            body,
          });
        };
        let response = await send();
        // A 401 has not executed the command. Rotate once, preserving its UUID.
        if (response.status === 401 && connection) response = await send(true);
        const result = await response.json();
        if (!response.ok || result.error)
          throw new FeatureRequestError(result.error ?? "No se pudo completar la solicitud.", response.status);
        return result.data;
      },
  });
}
export const webFeatures = createFeatureClient();
export function downloadCsv(csv: string, name = "movimientos.csv") {
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
