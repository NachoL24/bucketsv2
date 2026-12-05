import { z } from "zod";

export const contactOffsetAmountPattern = "^(?!0+(?:[.]0+)?$)[0-9]{1,14}(?:[.][0-9]{1,4})?$";

export const agreedContactOffsetInput = z.object({
  contactId: z.string().uuid(),
  currency: z.enum(["ARS", "USD"]),
  payableMovementIds: z.array(z.string().uuid()).min(1).max(30),
  amount: z.string().regex(new RegExp(contactOffsetAmountPattern)),
}).strict();

export const agreedContactOffsetSchema = {
  type: "object", additionalProperties: false,
  required: ["contactId", "currency", "payableMovementIds", "amount"],
  properties: {
    contactId: { type: "string", format: "uuid" },
    currency: { type: "string", enum: ["ARS", "USD"] },
    payableMovementIds: { type: "array", minItems: 1, maxItems: 30, uniqueItems: true,
      items: { type: "string", format: "uuid" } },
    amount: { type: "string", pattern: contactOffsetAmountPattern },
  },
};
export type AgreedContactOffset = z.infer<typeof agreedContactOffsetInput>;
