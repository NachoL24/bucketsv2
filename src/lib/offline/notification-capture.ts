import { registerPlugin } from "@capacitor/core";

export type NativeNotification = {
  id: string;
  source: string;
  amount: string;
  currency: "ARS" | "USD";
  occurredAt: string;
  rawText: string;
};

type NotificationCapturePlugin = {
  drain(): Promise<{ items: string }>;
  openNotificationAccessSettings(): Promise<void>;
};

export const NotificationCapture = registerPlugin<NotificationCapturePlugin>("NotificationCapture");
