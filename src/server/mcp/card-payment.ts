import type { PrismaClient } from "@prisma/client";
import { applyCardPayment, cardPaymentExchanges, previewCardPayment, reverseCardPayment } from "../services/card-payment";

const properties = {
  accountFromId: { type: "string", format: "uuid" }, accountToId: { type: "string", format: "uuid" },
  amount: { type: "string", description: "Positive amount in the account/card currency; at most 4 decimals." },
  occurredAt: { type: "string", format: "date-time" }, useFreeFunds: { type: "boolean", default: true },
  releaseExcess: { type: "boolean", default: true }, keepForeign: { type: "string", default: "0", description: "Extra nominal foreign margin to retain above required coverage." },
  exchange: { type: "object", additionalProperties: false, properties: { id: { type: "string", format: "uuid" }, amountFrom: { type: "string" } }, required: ["id", "amountFrom"],
    description: "Only an explicitly chosen already-recorded exchange, never inferred from amount/date proximity. Omit when cash came from income." },
};
const required = ["accountFromId", "accountToId", "amount", "occurredAt"];
export const cardPaymentToolDefinitions = [
  { name: "preview_card_payment", description: "Review a payment already made, without writes. Separates account liquidity, card debt, firm and foreign reserves, estimated coverage and free funds before/after. Proposes only positive free funds for the payment gap, conservative foreign excess release and optional explicit FX allocation. An actual payment can leave a visible firm deficit. Show the preview and warnings before registration; this never orders a bank transaction.", inputSchema: { type: "object", additionalProperties: false, properties, required } },
  { name: "register_card_payment", description: "Atomically record a reviewed payment already made, its free-fund coverage, optional allocation of a chosen prior exchange and foreign excess release. Use the exact preview payload/token and a stable clientMutationId. Retry identical requests after a lost response; never replace an uncertain key. A stale preview needs review again. Does not create income or execute bank transactions.", inputSchema: { type: "object", additionalProperties: false, properties: { ...properties, previewToken: { type: "string" }, clientMutationId: { type: "string", format: "uuid" } }, required: [...required, "previewToken", "clientMutationId"] } },
  { name: "list_card_payment_exchanges", description: "List already-recorded exchanges receiving the card currency with remaining allocation capacity. Present candidates for explicit selection; do not choose by proximity. Does not modify balances.", inputSchema: { type: "object", additionalProperties: false, properties: { cardId: { type: "string", format: "uuid" } }, required: ["cardId"] } },
  { name: "reverse_card_payment", description: "Compensate the payment and every associated budget adjustment atomically, keeping audit history. Idempotent by original payment ID. No bank refund is ordered. Refuses if released or converted funds have since been used; restore them first.", inputSchema: { type: "object", additionalProperties: false, properties: { movementId: { type: "string", format: "uuid" } }, required: ["movementId"] } },
];
export function handleCardPaymentToolCall(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "preview_card_payment": return previewCardPayment(db, userId, args);
    case "register_card_payment": return applyCardPayment(db, userId, args);
    case "list_card_payment_exchanges": return cardPaymentExchanges(db, userId, args);
    case "reverse_card_payment": return reverseCardPayment(db, userId, args);
    default: throw new Error("Unknown card payment tool");
  }
}
