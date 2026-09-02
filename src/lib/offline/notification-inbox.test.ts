import { describe, expect, it } from "vitest";

import { MemoryNotificationInboxRepository } from "@/lib/offline/notification-inbox-repository";
import { type NotificationCandidate } from "@/lib/offline/notifications";

const notification = (): NotificationCandidate => ({
  id: "notification-1",
  source: "Google Pay",
  sources: ["Google Pay", "Galicia"],
  amount: "10000",
  currency: "ARS",
  occurredAt: "2026-09-02T12:00:00.000Z",
  rawText: "Compra por $10.000",
  status: "needs_review",
});

describe("notification inbox", () => {
  it("persists candidates and lists only actionable ones", async () => {
    const inbox = new MemoryNotificationInboxRepository();
    await inbox.save(notification());

    const saved = notification();
    await inbox.save(saved);

    await expect(inbox.listActionable()).resolves.toEqual([saved]);
    await inbox.updateStatus(saved.id, "deferred");
    await expect(inbox.listActionable()).resolves.toHaveLength(0);
  });

  it("updates an existing candidate instead of duplicating it", async () => {
    const inbox = new MemoryNotificationInboxRepository();
    const original = notification();
    await inbox.save(original);
    await inbox.save({ ...original, rawText: "Actualizada" });

    await expect(inbox.listActionable()).resolves.toHaveLength(1);
    await expect(inbox.listActionable()).resolves.toEqual([
      expect.objectContaining({ rawText: "Actualizada" }),
    ]);
  });
});
