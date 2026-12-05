import { agreedContactOffsetInput, agreedContactOffsetSchema } from "../features/contact-offset-contract";
import { cancelContactBudgetOffsetInput, confirmContactBudgetOffsetInput, listContactBudgetOffsetsInput } from "../features/saved-contact-budget-offset-contract";
import { cancelContactBudgetOffset, confirmContactBudgetOffset, listContactBudgetOffsets, previewContactBudgetOffset } from "../services/saved-contact-budget-offset";
import type { PrismaClient } from "@prisma/client";

export const contactBudgetOffsetToolDefinitions = [
  { name: "preview_contact_budget_offset", description: "Preview an explicitly agreed contact offset. Returns the exact eligible amount and a token; no writes. An existing active agreement must be explicitly cancelled before a replacement.",
    inputSchema: agreedContactOffsetSchema },
  { name: "list_contact_budget_offsets", description: "List active saved contact offset agreements and their recalculated available amounts. Read only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "confirm_contact_budget_offset", description: "Save only budget metadata after the user explicitly approves a matching current preview. Pass its canonical input as agreement and its previewToken. Retry the same input/token only for the same request. Never create a payment, receipt or ledger movement.",
    inputSchema: { type: "object", additionalProperties: false, required: ["agreement", "previewToken"],
      properties: { agreement: agreedContactOffsetSchema, previewToken: { type: "string", pattern: "^[a-f0-9]{64}$" } } } },
  { name: "cancel_contact_budget_offset", description: "Cancel the specified saved budget agreement only with explicit user approval. Does not modify the ledger.",
    inputSchema: { type: "object", additionalProperties: false, required: ["agreementId"],
      properties: { agreementId: { type: "string", format: "uuid" } } } },
];

export async function handleContactBudgetOffsetTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "preview_contact_budget_offset": return previewContactBudgetOffset(db, userId, agreedContactOffsetInput.parse(args));
    case "list_contact_budget_offsets":
      listContactBudgetOffsetsInput.parse(args ?? {});
      return listContactBudgetOffsets(db, userId);
    case "confirm_contact_budget_offset": {
      const input = confirmContactBudgetOffsetInput.parse(args);
      return confirmContactBudgetOffset(db, userId, input.agreement, input.previewToken);
    }
    case "cancel_contact_budget_offset":
      return cancelContactBudgetOffset(db, userId, cancelContactBudgetOffsetInput.parse(args).agreementId);
    default: throw new Error("Unknown contact budget offset tool");
  }
}
