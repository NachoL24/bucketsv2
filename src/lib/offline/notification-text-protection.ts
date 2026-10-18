import { Capacitor } from "@capacitor/core";
import { NotificationCapture } from "./notification-capture";

export const NOTIFICATION_TEXT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export function canRetainNotificationText(occurredAt: string, now = Date.now()) {
  const timestamp = Date.parse(occurredAt);
  return Number.isFinite(timestamp) && timestamp > now - NOTIFICATION_TEXT_TTL_MS && timestamp <= now + 5 * 60 * 1000;
}

export interface NotificationTextProtection {
  seal(id: string, text: string): Promise<string | null>;
  open(id: string, ciphertext: string): Promise<string>;
}

export const notificationTextProtection: NotificationTextProtection = {
  async seal(id, text) {
    // Browser-only installations have no protected native key. Keep derived
    // fields for review, but never persist raw text with a key beside the data.
    if (Capacitor.getPlatform() !== "android") return null;
    const result = await NotificationCapture.sealText({ id, text: text.slice(0, 65536) });
    if (typeof result.ciphertext !== "string" || !result.ciphertext.startsWith("v1.")) throw new Error("Protected notification text unavailable");
    return result.ciphertext;
  },
  async open(id, ciphertext) {
    if (Capacitor.getPlatform() !== "android") throw new Error("Protected notification text unavailable");
    const result = await NotificationCapture.openText({ id, ciphertext });
    if (typeof result.text !== "string") throw new Error("Protected notification text unavailable");
    return result.text;
  },
};
