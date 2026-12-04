import { listCardCyclesInput, saveCardCycleInput } from "../services/card-statements";
import { listCardCycles, saveCardCycle } from "../services/card-statements";
import type { PrismaClient } from "@prisma/client";

const id = { type: "string", format: "uuid" };
const date = { type: "string", format: "date" };
const day = { type: ["integer", "null"], minimum: 1, maximum: 31 };

export const cardStatementTools = [
  {
    name: "list_card_cycles",
    description: "Read verified statement closing dates, due dates and payment/charge links for an owned card. Configured monthly days are suggestions only.",
    inputSchema: { type: "object", additionalProperties: false, required: ["cardId"], properties: { cardId: id } },
  },
  {
    name: "save_card_cycle",
    description: "Save explicitly verified card statement dates and link existing charged purchases or applied payments. Can also set habitual day suggestions or remove links without touching the ledger. Never create a payment or infer a statement from payment date or amount.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["mode", "cardId"],
      properties: {
        mode: { type: "string", enum: ["defaults", "statement", "unlink"] }, cardId: id,
        closingDay: day, dueDay: day, closedOn: date, dueOn: date,
        entries: { type: "array", maxItems: 100, items: { type: "object", additionalProperties: false,
          required: ["kind", "movementId"], properties: {
            kind: { type: "string", enum: ["charge", "payment"] }, movementId: id, amountApplied: { type: "string" },
          },
        } },
        movementIds: { type: "array", minItems: 1, maxItems: 100, items: id },
      },
    },
  },
];

export function handleCardStatementTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  if (name === "list_card_cycles") return listCardCycles(db, userId, listCardCyclesInput.parse(args));
  if (name === "save_card_cycle") return saveCardCycle(db, userId, saveCardCycleInput.parse(args));
  throw new Error("Unknown card statement tool.");
}
