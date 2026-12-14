import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { confirmContactPayment, contactPaymentInput, previewContactPayment } from "../features/contact-settlements";

const paymentSchema = {
  type: "object", additionalProperties: false,
  required: ["contactId", "accountId", "currency", "amount", "occurredAt", "netMutual", "reason", "clientMutationId"],
  properties: {
    contactId: { type: "string", format: "uuid", description: "Owned active contact ID; look up names with find_receipt_contact." },
    accountId: { type: "string", format: "uuid", description: "Owned bank or cash account actually debited; not a credit card." },
    currency: { type: "string", enum: ["ARS", "USD"] },
    amount: { type: "string", pattern: "^[0-9]+(\\.[0-9]{1,4})?$", description: "Positive amount actually sent, not the initial gross debt if offset." },
    occurredAt: { type: "string", description: "Actual payment date as YYYY-MM-DD if only the day is known (in the user's budget timezone), otherwise ISO date-time with an explicit timezone. Never use today's date for a prior payment." },
    netMutual: { type: "boolean", description: "True only if the user actually agreed to offset all reciprocal balances of this contact in this currency. False leaves receivables untouched." },
    reason: { type: "string", minLength: 1, maxLength: 500 },
    clientMutationId: { type: "string", format: "uuid", description: "One stable UUID for this exact payment, reused for preview, confirmation and retries." },
  },
};
const confirmation = z.object({ payment: contactPaymentInput, previewToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

export const contactPaymentTools = [
  { name: "preview_contact_payment",
    description: "Preview a transfer already paid to a contact. Shows the account debit, actual date, reciprocal offset if requested, and remaining gross debts/receivables. Rejects when newer activity would make applying this historical payment ambiguous. Read only; not a new expense or a bank transfer.",
    inputSchema: paymentSchema },
  { name: "confirm_contact_payment",
    description: "Record a transfer already sent, only when the user has authorized recording it. Confirm only if the preview's debit and offset match what actually happened. Use the exact payment and token returned by preview; identical retries with the same key do not duplicate the movement. Does not initiate a bank transfer or charge a spending bucket again.",
    inputSchema: { type: "object", additionalProperties: false, required: ["payment", "previewToken"],
      properties: { payment: paymentSchema, previewToken: { type: "string", pattern: "^[a-f0-9]{64}$" } } } },
];

export async function handleContactPaymentTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "preview_contact_payment": return previewContactPayment(db, userId, contactPaymentInput.parse(args));
    case "confirm_contact_payment": {
      const { payment, previewToken } = confirmation.parse(args);
      return confirmContactPayment(db, userId, payment, previewToken);
    }
    default: throw new Error("Unknown contact payment tool");
  }
}
