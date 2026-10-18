import type { FeatureHandlers } from "@/server/features/registry";
export type FeatureClient = {
  [K in keyof FeatureHandlers]: (
    input: unknown,
  ) => Promise<Awaited<ReturnType<FeatureHandlers[K]>>>;
};
export function createFeatureClient(
  connection?: () => Promise<{ baseUrl: string; accessToken: string }>,
): FeatureClient {
  return new Proxy({} as FeatureClient, {
    get:
      (_target, operation: string) =>
      async (input: unknown = {}) => {
        const remote = connection ? await connection() : null;
        const response = await fetch(`${remote?.baseUrl ?? ""}/api/features`, {
          method: "POST",
          credentials: remote ? "omit" : "same-origin",
          headers: {
            "Content-Type": "application/json",
            ...(remote
              ? { Authorization: `Bearer ${remote.accessToken}` }
              : {}),
          },
          body: JSON.stringify({ operation, input }),
        });
        const result = await response.json();
        if (!response.ok || result.error)
          throw new Error(result.error ?? "No se pudo completar la solicitud.");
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
