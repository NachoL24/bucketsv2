"use client";
import React, { useEffect, useState, type ReactNode } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
      <DialogContent className="max-h-[85dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Personalizar resumen</DialogTitle>
          <DialogDescription>
            Elegí qué módulos mostrar y en qué orden. La riqueza total y las alertas de integridad siempre permanecen visibles.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={loading || busy} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["simple", "budget", "patrimonio"] as const).map((name) => (
              <Button
                key={name}
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => setDraft(preset(name))}
              >
                Preset {name}
              </Button>
            ))}
          </div>
          <ol className="space-y-2">
            {draft.order.map((id, index) => (
              <li key={id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
                <label className="flex min-h-11 min-w-40 flex-1 items-center gap-2">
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
                  />
                  {moduleLabels[id]}
                </label>
                {([-1, 1] as const).map((delta) => (
                  <Button
                    key={delta}
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11"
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
                  </Button>
                ))}
              </li>
            ))}
          </ol>
          <p role="status" aria-live="polite">
            {loading ? "Cargando preferencias…" : message}
          </p>
        </fieldset>
        <DialogFooter className="sm:justify-between">
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDraft(saved)}>
            Descartar cambios
          </Button>
          <Button type="button" className="min-h-11" onClick={() => void save()} disabled={loading || busy}>
            Guardar resumen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  const content = children(saved, {
    openSettings: () => setSettingsOpen(true),
    settingsPanel,
  });
  return settingsPanelPlacement === "caller" ? content : (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        onClick={() => setSettingsOpen(true)}
      >
        Personalizar resumen
      </Button>
      {settingsPanel}
      {content}
    </>
  );
}
