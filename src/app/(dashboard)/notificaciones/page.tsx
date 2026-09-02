"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Clock3, EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import {
  IndexedDbNotificationInboxRepository,
} from "@/lib/offline/notification-inbox-repository";
import { type NotificationCandidate } from "@/lib/offline/notifications";
import { isCapacitorClient } from "@/lib/offline/submit";

const inbox = new IndexedDbNotificationInboxRepository();

export default function NotificacionesPage() {
  const [candidates, setCandidates] = useState<NotificationCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    if (!isCapacitorClient()) {
      setLoading(false);
      return;
    }
    setCandidates(await inbox.listActionable());
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function updateStatus(id: string, status: NotificationCandidate["status"]) {
    await inbox.updateStatus(id, status);
    await refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-sm font-medium text-primary">Revisión inteligente</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Bell className="size-6" /> Notificaciones
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Revisá los pagos detectados antes de convertirlos en movimientos.
        </p>
      </div>

      {!isCapacitorClient() ? (
        <p className="text-sm text-muted-foreground">La bandeja está disponible en la app móvil.</p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground">Cargando detecciones...</p>
      ) : candidates.length === 0 ? (
        <Card className="glass-panel">
          <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
            <Bell className="size-8 text-muted-foreground" />
            <p className="font-medium">No hay notificaciones para revisar</p>
            <p className="text-sm text-muted-foreground">Cuando detectemos un pago, va a aparecer acá.</p>
          </CardContent>
        </Card>
      ) : (
        <section className="space-y-3" aria-label="Notificaciones para revisar">
          {candidates.map((candidate) => (
            <Card key={candidate.id} className="glass-panel border-primary/30">
              <CardContent className="space-y-4 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">Pago detectado</p>
                    <p className="text-sm text-muted-foreground">
                      {candidate.merchant || "Comercio no identificado"}
                    </p>
                  </div>
                  <p className="shrink-0 text-lg font-semibold tabular-nums text-primary">
                    {formatCurrency(candidate.amount, candidate.currency)}
                  </p>
                </div>
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>Fuentes: {candidate.sources.join(" + ")}</p>
                  <p>{new Date(candidate.occurredAt).toLocaleString("es-AR")}</p>
                  <p className="whitespace-pre-line break-words">{candidate.rawText}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="gap-2" disabled>
                    <Bell className="size-4" /> Completar movimiento
                  </Button>
                  <Button type="button" variant="outline" className="gap-2" onClick={() => void updateStatus(candidate.id, "deferred")}>
                    <Clock3 className="size-4" /> Más tarde
                  </Button>
                  <Button type="button" variant="ghost" className="gap-2" onClick={() => void updateStatus(candidate.id, "ignored")}>
                    <EyeOff className="size-4" /> Ignorar
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
