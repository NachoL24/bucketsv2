import type { PrismaClient } from "@prisma/client";

import { listReimbursementConfirmations, listReimbursementConfirmationsInput, saveReimbursementConfirmation, saveReimbursementConfirmationInput } from "../services/reimbursement-confirmations";

export const reimbursementConfirmationTools = [
  {
    name: "list_reimbursement_confirmations",
    description: "List explicitly saved card reimbursement confirmations, original and remaining confirmed amounts, and their states. These are not cash. Use get_spendable_budget for current card and reserve eligibility.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "save_reimbursement_confirmation",
    description: "Save or clear planning metadata for an existing owned card recovery. Confirm requires an explicit amount in the recovery's currency and the latest date promised by the payer; do not infer either. Does not create or settle any ledger movement.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["mode", "recoveryId"],
      properties: {
        mode: { type: "string", enum: ["confirm", "clear"] }, recoveryId: { type: "string", format: "uuid" },
        amount: { type: "string", description: "Explicitly confirmed amount in native currency (required in confirm mode)." },
        receivedBy: { type: "string", format: "date", description: "Latest promised local date (required in confirm mode)." },
      },
    },
  },
];

export function handleReimbursementConfirmationTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  if (name === "list_reimbursement_confirmations") {
    listReimbursementConfirmationsInput.parse(args);
    return listReimbursementConfirmations(db, userId);
  }
  if (name === "save_reimbursement_confirmation") {
    return saveReimbursementConfirmation(db, userId, saveReimbursementConfirmationInput.parse(args));
  }
  throw new Error("Unknown reimbursement confirmation tool.");
}
