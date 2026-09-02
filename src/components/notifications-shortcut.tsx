"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { IndexedDbNotificationInboxRepository } from "@/lib/offline/notification-inbox-repository";
import { isCapacitorClient } from "@/lib/offline/submit";

const inbox = new IndexedDbNotificationInboxRepository();

export function NotificationsShortcut() {
  const [count, setCount] = useState(0);
  const refresh = useCallback(async () => {
    if (!isCapacitorClient()) return;
    setCount((await inbox.listActionable()).length);
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  return (
    <div className="flex justify-end">
      <Button asChild variant="outline" size="sm" className="relative min-h-11 gap-2 rounded-xl">
        <Link href="/notificaciones" aria-label={count > 0 ? `Avisos, ${count} pendientes` : "Avisos"}>
          <Bell className="size-4" />
          <span>Avisos</span>
          {count > 0 && (
            <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              {count > 9 ? "9+" : count}
            </span>
          )}
        </Link>
      </Button>
    </div>
  );
}
