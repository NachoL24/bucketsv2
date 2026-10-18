"use client";
import { useEffect, useState } from "react";
import type { FeatureClient } from "./client";
export function useFeatureQuery<K extends keyof FeatureClient>(
  client: FeatureClient,
  operation: K,
  input: unknown = {},
) {
  type Data = Awaited<ReturnType<FeatureClient[K]>>;
  const [data, setData] = useState<Data | null>(null);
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
        if (active) setData(value);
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
  return { data, error, loading, reload: () => setVersion((old) => old + 1) };
}
