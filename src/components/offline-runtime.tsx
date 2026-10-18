"use client";
import { useEffect } from "react";
import { isCapacitorClient } from "@/lib/offline/submit";
import { useNotificationCapture } from "@/lib/offline/use-notification-capture";

export function OfflineRuntime() {
  useNotificationCapture(isCapacitorClient());
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
  }, []);
  return null;
}
