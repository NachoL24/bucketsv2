export type ReviewMovementType = "income" | "expense" | "transfer" | "credit_payment";

export type NotificationReviewInput = {
  notificationId: string;
  amount: string;
  currency: "ARS" | "USD";
  occurredAt: string;
  type?: ReviewMovementType;
  accountFromId?: string;
  accountIsCreditCard?: boolean;
  accountToId?: string;
  bucketId?: string;
  description?: string;
  sharedWith?: string;
  bucketAmount?: string;
  rate?: string;
};

export type ReviewedMovementPayload = Record<string, string | undefined> & {
  type: string;
};

export function buildMovementFromNotification(
  input: NotificationReviewInput,
): ReviewedMovementPayload {
  if (!input.type) throw new Error("Elegí el tipo de movimiento");
  if (input.type === "income" && !input.accountToId) throw new Error("Elegí una cuenta");
  if (input.type !== "income" && !input.accountFromId) throw new Error("Elegí una cuenta");
  if (input.type === "transfer" && !input.accountToId) throw new Error("Elegí una cuenta destino");
  if (input.type === "credit_payment" && !input.accountToId) throw new Error("Elegí una tarjeta");
  if (!input.amount.trim()) throw new Error("El importe es obligatorio");

  const common = {
    occurredAt: input.occurredAt,
    description: input.description?.trim() || undefined,
  };

  switch (input.type) {
    case "income":
      return { type: "income", accountToId: input.accountToId, amountTo: input.amount, ...common };
    case "transfer":
      return {
        type: "transfer",
        accountFromId: input.accountFromId,
        accountToId: input.accountToId,
        amountFrom: input.amount,
        ...common,
      };
    case "credit_payment":
      return {
        type: "credit_payment",
        accountFromId: input.accountFromId,
        accountToId: input.accountToId,
        amountFrom: input.amount,
        ...common,
      };
    case "expense":
      return {
        type: input.accountIsCreditCard ? "credit_expense" : "expense",
        ...(input.accountIsCreditCard
          ? { accountToId: input.accountFromId, amountTo: input.amount }
          : { accountFromId: input.accountFromId, amountFrom: input.amount }),
        bucketId: input.bucketId,
        bucketAmount: input.bucketAmount,
        sharedWith: input.sharedWith?.trim() || undefined,
        rate: input.rate,
        ...common,
      };
  }
}
