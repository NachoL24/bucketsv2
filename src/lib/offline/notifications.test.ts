import { describe, expect, it } from "vitest";

import {
  groupNotificationCandidates,
  type NotificationCandidateInput,
} from "@/lib/offline/notifications";

const candidate = (overrides: Partial<NotificationCandidateInput> = {}): NotificationCandidateInput => ({
  source: "Google Pay",
  amount: "10000",
  currency: "ARS",
  occurredAt: "2026-09-02T12:00:00.000Z",
  rawText: "Compra por $10.000",
  ...overrides,
});

describe("notification candidate deduplication", () => {
  it("groups Google Pay and Galicia notifications for the same payment", () => {
    const grouped = groupNotificationCandidates([
      candidate(),
      candidate({
        source: "Galicia",
        occurredAt: "2026-09-02T12:00:04.000Z",
        rawText: "Compra Visa por $10.000",
      }),
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].sources).toEqual(["Google Pay", "Galicia"]);
    expect(grouped[0].amount).toBe("10000");
    expect(grouped[0].status).toBe("needs_review");
  });

  it("does not group equal payments outside the deduplication window", () => {
    const grouped = groupNotificationCandidates([
      candidate(),
      candidate({
        source: "Galicia",
        occurredAt: "2026-09-02T12:03:00.000Z",
      }),
    ]);

    expect(grouped).toHaveLength(2);
  });

  it("does not group unrelated equal amounts from different contexts", () => {
    const grouped = groupNotificationCandidates([
      candidate({ merchant: "Kiosco Norte", accountHint: "Visa Galicia" }),
      candidate({ source: "Mercado Pago", merchant: "Farmacia Sur", accountHint: "Wallbit" }),
    ]);

    expect(grouped).toHaveLength(2);
  });
});
