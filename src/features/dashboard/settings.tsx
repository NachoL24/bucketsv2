"use client";
import React, { useEffect, useState, type ReactNode } from "react";
import type { FeatureClient } from "@/features/shared/client";
import {
  dashboardPreferences,
  moduleLabels,
  preset,
  type DashboardPreferences,
} from "./preferences";
function readCache(key: string) {
  try {
    const parsed = dashboardPreferences.safeParse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export function DashboardSettings({
  userId,
  client,
  children,
  settingsPanelPlacement = "before-children",
}: {
  userId: string;
  client: FeatureClient;
  children: (
    preferences: DashboardPreferences,
    controls: { openSettings: () => void; settingsPanel: ReactNode },
  ) => ReactNode;
  settingsPanelPlacement?: "before-children" | "caller";
}) {
  const cacheKey = `buckets:dashboard:${userId}:v1`;
  const [saved, setSaved] = useState(
    () => readCache(cacheKey) ?? preset("budget"),
  );
  const [draft, setDraft] = useState(saved);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    let active = true;
    client
      .dashboardGet({})
      .then((value) => {
        if (!active) return;
        setSaved(value);
        setDraft(value);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(value));
        } catch {
          /* Preferences still work without local storage. */
        }
      })
      .catch(() => {
        if (active)
          setMessage(
            "Sin conexión: usando preferencias guardadas. Los cambios requieren conexión.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, cacheKey]);
  const save = async () => {
    setBusy(true);
    setMessage("");
    try {
      const value = await client.dashboardSave(draft);
      setSaved(value);
      setDraft(value);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(value));
      } catch {
        /* Optional cache. */
      }
      setMessage("Preferencias guardadas para todos tus dispositivos.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "No se pudo guardar.",
      );
    } finally {
      setBusy(false);
    }
  };
  const settingsPanel = (
      <details
        id="dashboard-settings"
        open={settingsOpen}
        onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
        className="rounded-xl border p-4"
      >
        <summary className="cursor-pointer font-medium">
          Personalizar resumen
        </summary>
        <p className="my-2 text-sm">
          Las alertas de integridad y reconciliación siempre se muestran.
        </p>
        <fieldset disabled={loading || busy} className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {(["simple", "budget", "patrimonio"] as const).map((name) => (
              <button
                key={name}
                type="button"
                className="rounded border px-3 py-2"
                onClick={() => setDraft(preset(name))}
              >
                Preset {name}
              </button>
            ))}
          </div>
          <ol className="space-y-2">
            {draft.order.map((id, index) => (
              <li key={id} className="flex flex-wrap items-center gap-2">
                <label className="min-w-40 flex-1">
                  <input
                    type="checkbox"
                    checked={!draft.hidden.includes(id)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        hidden: e.target.checked
                          ? draft.hidden.filter((value) => value !== id)
                          : [...draft.hidden, id],
                      })
                    }
                  />{" "}
                  {moduleLabels[id]}
                </label>
                {([-1, 1] as const).map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    className="rounded border p-2"
                    disabled={
                      index + delta < 0 || index + delta >= draft.order.length
                    }
                    aria-label={`${delta < 0 ? "Subir" : "Bajar"} ${moduleLabels[id]}`}
                    onClick={() => {
                      const order = [...draft.order];
                      [order[index], order[index + delta]] = [
                        order[index + delta],
                        order[index],
                      ];
                      setDraft({ ...draft, order });
                    }}
                  >
                    {delta < 0 ? "↑" : "↓"}
                  </button>
                ))}
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="rounded border px-3 py-2"
            onClick={() => void save()}
          >
            Guardar resumen
          </button>
          <button
            type="button"
            className="ml-2 rounded border px-3 py-2"
            onClick={() => setDraft(saved)}
          >
            Descartar cambios
          </button>
        </fieldset>
        <p role="status">{loading ? "Cargando preferencias…" : message}</p>
      </details>
  );
  const content = children(saved, {
    openSettings: () => setSettingsOpen(true),
    settingsPanel,
  });
  return settingsPanelPlacement === "caller" ? content : <>{settingsPanel}{content}</>;
}
