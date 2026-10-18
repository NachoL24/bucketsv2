import { registerPlugin } from "@capacitor/core";

export type NativeNotification = {
  id: string;
  source: string;
  packageName?: string;
  amount?: string;
  currency?: "ARS" | "USD";
  occurredAt: string;
  rawText: string;
};

type NotificationCapturePlugin = {
  drain(): Promise<{ items: string }>;
  readPending(): Promise<{ items: string }>;
  acknowledge(options: { ids: string[] }): Promise<void>;
  sealText(options: { id: string; text: string }): Promise<{ ciphertext: string }>;
  openText(options: { id: string; ciphertext: string }): Promise<{ text: string }>;
  configure(options: { packageFragments: string[]; financialTerms: string[] }): Promise<void>;
  openNotificationAccessSettings(): Promise<void>;
};

export const NotificationCapture = registerPlugin<NotificationCapturePlugin>("NotificationCapture");
