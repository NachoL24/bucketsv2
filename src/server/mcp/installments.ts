import { convertExpenseToInstallments, convertExpenseInput } from "@/server/features/installment-conversion";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  changeInstallmentDate,
  changeInstallmentInput,
  changeSeries,
  changeSeriesInput,
  confirmInstallment,
  confirmInstallmentInput,
  createSeries,
  createSeriesInput,
  listSeries,
} from "@/server/features/installments";

// Keep the app's validations, including firstNumber <= count, at the MCP boundary.
const createInput = createSeriesInput.innerType().strict().pipe(createSeriesInput);
const accelerateInput = changeSeriesInput.required({ dueDate: true }).strict();
const cancelInput = changeSeriesInput.omit({ dueDate: true }).strict();
const emptyInput = z.object({}).strict();
const id = { type: "string", format: "uuid" };
const date = { type: "string", format: "date", description: "Calendar date (YYYY-MM-DD)" };
const reason = { type: "string", minLength: 1, maxLength: 500, description: "Reason for the change, recorded in the audit history" };
const amount = { type: "string", pattern: "^\\d+(?:\\.\\d{1,4})?$", description: "Positive decimal string, up to four decimal places and less than 100000000000000" };

export const installmentToolDefinitions = [
  {
    name: "convert_expense_to_installments",
    description: "Convert an existing full credit-card purchase into installments without rewriting its purchase, recoveries or budget. Appends an audited debt deferral and preserves reserves for total commitment. First installment is confirmed. Reuse clientMutationId only for the identical request; dates are explicit, with cent rounding and remainder in the last installment. Refunds and cancellation require separate supported accounting workflows.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      movementId: id, clientMutationId: id,
      expectedTotal: { type: "string", description: "Original gross purchase amount in exact cents; fails if changed" },
      dueDates: { type: "array", minItems: 2, maxItems: 120, items: date, description: "Strictly increasing explicit dates for ALL installments, including installment 1" },
      reason,
    }, required: ["movementId", "clientMutationId", "expectedTotal", "dueDates", "reason"] },
  },
  {
    name: "list_installment_series",
    description: "List your installment purchases (cuotas), installment IDs, amounts, dates, statuses, linked movement IDs and audit events, plus monthly projections by currency and the native reserve and uncovered balance for each reserved purchase. Planned installments are commitments, not posted card debt.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_installment_series",
    description: "Plan a credit-card purchase in installments (cuotas). Does not create posted charges. If the user expressly asks to set money aside, supply reserve to dedicate currently unassigned native funds to this purchase; otherwise leave reserve omitted. Confirm each installment separately. Dates recur monthly from firstDueDate, clamped to month end; no card closing date is inferred. Does not convert or remove an existing full-amount charge. A creation with reserve is idempotent using its clientMutationId; creations without reserve are not, so list series before retrying.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { ...id, description: "Your active credit card ID; its currency determines the purchase currency" },
        bucketId: { ...id, description: "Your active category bucket ID, not a card payment reserve bucket" },
        description: { type: "string", minLength: 1, maxLength: 500, description: "Purchase description" },
        total: { ...amount, description: `${amount.description}. Full purchase total across count installments, including installments before firstNumber` },
        count: { type: "integer", minimum: 1, maximum: 120, description: "Total number of installments for the entire purchase" },
        firstDueDate: { ...date, description: "Explicit due date for firstNumber (YYYY-MM-DD)" },
        firstNumber: { type: "integer", minimum: 1, maximum: 120, default: 1, description: "First installment to plan (1 through count). Earlier installments are omitted; no historical charges are inferred" },
        reserve: { type: "object", additionalProperties: false, required: ["clientMutationId"], properties: {
          clientMutationId: { ...id, description: "Reuse only for the same plan and reservation request" },
          sourceCurrency: { type: "string", enum: ["ARS", "USD"], description: "Existing unassigned cash currency; defaults to the card currency. No exchange occurs." },
          amount: { ...amount, description: "Optional partial reservation in sourceCurrency. Omit to reserve every pending installment in full at the current reference." },
        } },
      },
      required: ["cardId", "bucketId", "description", "total", "count", "firstDueDate"],
      additionalProperties: false,
    },
  },
  {
    name: "confirm_installment",
    description: "For a converted purchase, post card debt only: no new budget consumption or recovery. existingMovementId and rate are rejected, and occurredAt defaults to the due date in the user timezone. For ordinary series, confirm one planned installment, creating its credit_expense and applying the usual budget/reserve effects. A reserved installment must be posted through this tool; it cannot be attached retroactively to a charge already entered from a different budget. Otherwise, optionally link an existing movement owned by you with exactly the same card, category, currency and installment amount, not already linked to another installment. A full-purchase charge cannot be split or converted here. Retries of a confirmed installment return its existing movement without another charge. Cancelled installments cannot be confirmed.",
    inputSchema: {
      type: "object",
      properties: {
        id: { ...id, description: "Installment ID (items[].id from list_installment_series), not the series ID" },
        existingMovementId: { ...id, description: "Optional matching credit_expense ID to link without creating a charge; rate and occurredAt do not modify an existing movement" },
        rate: { ...amount, description: "Optional exchange rate in ARS per USD for a new charge. Falls back to your reference rate; cross-currency spending requires an available rate" },
        occurredAt: { type: "string", format: "date-time", description: "Optional UTC ISO timestamp; defaults to now for ordinary series, or the explicit due date in the user timezone for converted purchases" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "change_installment_date",
    description: "Change the due date of one planned installment and record a reason. Confirmed and cancelled installments cannot be changed; no financial movement is created.",
    inputSchema: {
      type: "object",
      properties: { id: { ...id, description: "Installment ID, not the series ID" }, dueDate: date, reason },
      required: ["id", "dueDate", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "accelerate_installment_series",
    description: "Move ALL remaining planned installments of a purchase to the SAME explicit dueDate and audit the reason. Does not confirm charges, pay the card, or shift the monthly schedule. Confirmed and cancelled installments stay unchanged.",
    inputSchema: {
      type: "object",
      properties: { id: { ...id, description: "Purchase series ID from list_installment_series" }, dueDate: date, reason },
      required: ["id", "dueDate", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_installment_series",
    description: "Cancel ALL remaining planned installments of an ordinary purchase and audit the reason. Converted purchases cannot be cancelled without a supported accounting reversal. Releases only the dedicated reservation for cancelled, unposted installments. Confirmed charges, card debt and their payment coverage are preserved. Does not refund, delete movements, or undo a full-purchase charge.",
    inputSchema: {
      type: "object",
      properties: { id: { ...id, description: "Purchase series ID from list_installment_series" }, reason },
      required: ["id", "reason"],
      additionalProperties: false,
    },
  },
];

// Called only after the central dispatcher has enforced the authenticated scopes.
export async function handleInstallmentToolCall(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "convert_expense_to_installments":
      return convertExpenseToInstallments(db, userId, convertExpenseInput.parse(args));
    case "list_installment_series":
      emptyInput.parse(args);
      return listSeries(db, userId);
    case "create_installment_series":
      return createSeries(db, userId, createInput.parse(args));
    case "confirm_installment":
      return confirmInstallment(db, userId, confirmInstallmentInput.strict().parse(args));
    case "change_installment_date":
      return changeInstallmentDate(db, userId, changeInstallmentInput.strict().parse(args));
    case "accelerate_installment_series":
      return changeSeries(db, userId, accelerateInput.parse(args));
    case "cancel_installment_series":
      return changeSeries(db, userId, cancelInput.parse(args));
    default:
      throw new Error(`Herramienta de cuotas '${name}' desconocida.`);
  }
}
