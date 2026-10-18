"use client";
import { useEffect } from "react";
import { NotificationCapture, type NativeNotification } from "./notification-capture";
import { groupNotificationCandidates } from "./notifications";
import { IndexedDbNotificationInboxRepository } from "./notification-inbox-repository";
import { notificationCaptureConfiguration, parseCapturedNotifications } from "./parsers";
const inbox = new IndexedDbNotificationInboxRepository();

export function useNotificationCapture(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let draining = false;
    let stopped = false;
    const drain = async () => {
      if (draining || stopped) return;
      draining = true;
      try {
        const response = await NotificationCapture.readPending();
        const items: unknown = JSON.parse(response.items);
        if (!Array.isArray(items) || items.length === 0) return;
        const grouped = groupNotificationCandidates(await parseCapturedNotifications(items as NativeNotification[]));
        if (stopped) return;
        await Promise.all(grouped.map((candidate) => inbox.save(candidate)));
        await NotificationCapture.acknowledge({ ids: (items as NativeNotification[]).map((item) => item.id) });
      } catch { /* Optional native capture must not block the application. */ }
      finally { draining = false; }
    };
    void NotificationCapture.configure(notificationCaptureConfiguration())
      .catch(() => { /* Existing APKs keep their built-in allowlist. */ })
      .then(drain);
    const interval = window.setInterval(() => void drain(), 3000);
    return () => { stopped = true; window.clearInterval(interval); };
  }, [enabled]);
}
