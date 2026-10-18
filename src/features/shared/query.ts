"use client";
import { useEffect, useState } from "react";
import type { FeatureClient } from "./client";
export function useFeatureQuery<K extends keyof FeatureClient>(
  client: FeatureClient,
  operation: K,
  input: unknown = {},
) {
  type Data = Awaited<ReturnType<FeatureClient[K]>>;
  const [result, setResult] = useState<{ client: FeatureClient; operation: K; key: string; value: Data } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const key = JSON.stringify(input);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (client[operation](JSON.parse(key)) as Promise<Data>)
      .then((value) => {
        if (active) setResult({ client, operation, key, value });
      })
      .catch((err) => {
        if (active)
          setError(err instanceof Error ? err.message : "Error de conexión");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, operation, key, version]);
  const data = result?.client === client && result.operation === operation && result.key === key ? result.value : null;
  return { data, error, loading, reload: () => setVersion((old) => old + 1) };
}
