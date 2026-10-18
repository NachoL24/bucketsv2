"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { IndexedDbNotificationInboxRepository } from "@/lib/offline/notification-inbox-repository";
import { isCapacitorClient } from "@/lib/offline/submit";

const inbox = new IndexedDbNotificationInboxRepository();

export function NotificationsShortcut() {
  const [count, setCount] = useState(0);
  const refresh = useCallback(async () => {
    if (!isCapacitorClient()) return;
    try {
      setCount((await inbox.listActionable()).length);
    } catch {
      // Optional badge refresh must not leak storage/crypto errors to telemetry.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  return (
    <Link
        href="/notificaciones"
        aria-label={count > 0 ? `Avisos, ${count} pendientes` : "Avisos"}
        className="relative inline-flex min-h-11 items-center gap-2 rounded-xl border border-input bg-background/40 px-3 text-sm font-medium transition-all duration-200 hover:-translate-y-0.5 hover:bg-muted active:translate-y-0 active:scale-95 focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <Bell className="size-4" />
        <span>Avisos</span>
        {count > 0 && (
          <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </Link>
  );
}
