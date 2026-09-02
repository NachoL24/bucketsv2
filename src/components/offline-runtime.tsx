"use client";

import { useEffect } from "react";

import { groupNotificationCandidates } from "@/lib/offline/notifications";
import { IndexedDbNotificationInboxRepository } from "@/lib/offline/notification-inbox-repository";
import { isCapacitorClient } from "@/lib/offline/submit";
import { NotificationCapture, type NativeNotification } from "@/lib/offline/notification-capture";

const inbox = new IndexedDbNotificationInboxRepository();

export function OfflineRuntime() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" });
    }
    if (!isCapacitorClient()) return;

    const drainNotifications = async () => {
      try {
        const response = await NotificationCapture.drain();
        const items = JSON.parse(response.items) as NativeNotification[];
        const grouped = groupNotificationCandidates(items);
        await Promise.all(grouped.map((candidate) => inbox.save(candidate)));
      } catch {
        // Native notification capture is optional; never block app startup.
      }
    };

    void drainNotifications();
    const interval = window.setInterval(() => void drainNotifications(), 3000);
    return () => window.clearInterval(interval);
  }, []);

  return null;
}
