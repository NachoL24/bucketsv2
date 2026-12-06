import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { confirmContactReceipt, contactReceiptInput, previewContactReceipt } from "../features/contact-settlements";

const receiptSchema = {
  type: "object", additionalProperties: false,
  required: ["contactId", "accountId", "currency", "amount", "reason", "clientMutationId"],
  properties: {
    contactId: { type: "string", format: "uuid" },
    accountId: { type: "string", format: "uuid", description: "Owned bank or cash account that received the transfer; not a credit card." },
    currency: { type: "string", enum: ["ARS", "USD"] },
    amount: { type: "string", pattern: "^[0-9]+(\\.[0-9]{1,4})?$" },
    reason: { type: "string", minLength: 1, maxLength: 500 },
    clientMutationId: { type: "string", format: "uuid", description: "One stable UUID for this exact receipt, reused for preview, confirmation and retries." },
  },
};
const findContactInput = z.object({ name: z.string().trim().min(1).max(100) }).strict();
const confirmInput = z.object({ receipt: contactReceiptInput, previewToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

export const contactReceiptTools = [
  { name: "find_receipt_contact", description: "Find authenticated user's active contacts by name to identify the payer for a real receipt. Read only.",
    inputSchema: { type: "object", additionalProperties: false, required: ["name"],
      properties: { name: { type: "string", minLength: 1, maxLength: 100 } } } },
  { name: "preview_contact_receipt",
    description: "Preview an already received transfer against a contact's net debt. Shows bank credit, reciprocal offset, remaining debt, and the maximum amount existing card recovery rules may reserve. Does not write.",
    inputSchema: receiptSchema },
  { name: "confirm_contact_receipt",
    description: "Record a real transfer already received, only when the user has authorized recording it. Use the exact receipt and token returned by preview. Credit the real account and settle the contact once; reciprocal offsets and existing card reserve rules apply. Do not use to initiate a bank transfer or record ordinary income.",
    inputSchema: { type: "object", additionalProperties: false, required: ["receipt", "previewToken"],
      properties: { receipt: receiptSchema, previewToken: { type: "string", pattern: "^[a-f0-9]{64}$" } } } },
];

export async function handleContactReceiptTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "find_receipt_contact": {
      const { name } = findContactInput.parse(args);
      const contacts = await db.contact.findMany({
        where: { userId, archivedAt: null, name: { contains: name.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } },
        select: { id: true, name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }], take: 21,
      });
      return { contacts: contacts.slice(0, 20), truncated: contacts.length > 20 };
    }
    case "preview_contact_receipt": return previewContactReceipt(db, userId, contactReceiptInput.parse(args));
    case "confirm_contact_receipt": {
      const { receipt, previewToken } = confirmInput.parse(args);
      return confirmContactReceipt(db, userId, receipt, previewToken);
    }
    default: throw new Error("Unknown contact receipt tool");
  }
}
