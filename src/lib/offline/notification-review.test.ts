import { describe, expect, it } from "vitest";

import {
  buildMovementFromNotification,
  type NotificationReviewInput,
} from "@/lib/offline/notification-review";

const base: NotificationReviewInput = {
  notificationId: "notification-1",
  amount: "10000",
  currency: "ARS",
  occurredAt: "2026-09-02T12:00:00.000Z",
  type: "expense",
  accountFromId: "visa-galicia",
  accountIsCreditCard: true,
  bucketId: "supermercado",
  description: "Compra semanal",
};

describe("notification review", () => {
  it("builds a movement payload only after all required review data is present", () => {
    expect(buildMovementFromNotification(base)).toEqual({
      type: "credit_expense",
      accountToId: "visa-galicia",
      bucketId: "supermercado",
      amountTo: "10000",
      occurredAt: base.occurredAt,
      description: "Compra semanal",
    });
  });

  it("sends card payments with the amount field required by movement.create", () => {
    expect(buildMovementFromNotification({
      ...base,
      type: "credit_payment",
      accountFromId: "galicia-ars",
      accountToId: "visa-galicia",
    })).toEqual({
      type: "credit_payment",
      accountFromId: "galicia-ars",
      accountToId: "visa-galicia",
      amount: "10000",
      occurredAt: base.occurredAt,
      description: "Compra semanal",
    });
  });

  it("sends transfers with the amount field required by movement.create", () => {
    expect(buildMovementFromNotification({
      ...base,
      type: "transfer",
      accountFromId: "galicia-ars",
      accountToId: "wallbit-ars",
    })).toEqual({
      type: "transfer",
      accountFromId: "galicia-ars",
      accountToId: "wallbit-ars",
      amount: "10000",
      occurredAt: base.occurredAt,
      description: "Compra semanal",
    });
  });

  it("rejects a review without a type or account", () => {
    expect(() => buildMovementFromNotification({ ...base, type: undefined })).toThrow(
      "Elegí el tipo de movimiento",
    );
    expect(() => buildMovementFromNotification({ ...base, accountFromId: "" })).toThrow(
      "Elegí una cuenta",
    );
  });
});
