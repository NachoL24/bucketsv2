import type { PrismaClient } from "@prisma/client";

// Alta de tarjeta de crédito. Crea y vincula su bucket reserve de pago en una
// sola transacción: el bucket primero, luego la cuenta apuntándolo. El CHECK
// (credit_card exige payment_bucket_id) y la FK quedan satisfechos atómicamente.
export interface CreateCreditCardInput {
  name: string;
  currency: "ARS" | "USD";
  /** Nombre del bucket reserve de pago. Default: "Pago <name>". */
  paymentBucketName?: string;
  groupKey?: string;
}

export async function createCreditCard(
  db: PrismaClient,
  userId: string,
  input: CreateCreditCardInput,
) {
  const paymentBucketName = input.paymentBucketName ?? `Pago ${input.name}`;

  return db.$transaction(async (tx) => {
    const bucket = await tx.bucket.create({
      data: {
        userId,
        name: paymentBucketName,
        type: "reserve",
        currency: input.currency,
      },
    });

    const account = await tx.account.create({
      data: {
        userId,
        name: input.name,
        type: "credit_card",
        currency: input.currency,
        groupKey: input.groupKey,
        paymentBucketId: bucket.id,
      },
    });

    return { account, paymentBucket: bucket };
  });
}
