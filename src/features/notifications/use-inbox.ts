"use client";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { IndexedDbNotificationInboxRepository } from "@/lib/offline/notification-inbox-repository";
import type { NotificationCandidate } from "@/lib/offline/notifications";
import { isCapacitorClient } from "@/lib/offline/submit";
const inbox = new IndexedDbNotificationInboxRepository();
export function useNotificationInbox() {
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
    void refresh().catch(() => {
      setLoading(false);
      toast.error("No se pudo cargar la bandeja de notificaciones");
    });
    const interval = window.setInterval(() => {
      void refresh().catch(() => {});
    }, 3000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  async function updateStatus(
    id: string,
    status: NotificationCandidate["status"],
  ) {
    try {
      await inbox.updateStatus(id, status);
      await refresh();
    } catch {
      toast.error("No se pudo actualizar la notificación");
    }
  }

  return {
    candidates,
    loading,
    refresh,
    updateStatus,
    markConfirmed: (id: string) => inbox.updateStatus(id, "confirmed"),
  };
}
