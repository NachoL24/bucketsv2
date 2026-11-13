import { z } from "zod";

// Match NUMERIC(18,4); don't let the DB silently round a reviewed amount.
const amount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Usá hasta 4 decimales, sin separador de miles.");
export const cardPaymentPreviewInput = z.object({
  accountFromId: z.string().uuid(), accountToId: z.string().uuid(),
  amount: amount.refine(value => /[1-9]/.test(value), "El importe debe ser positivo."),
  occurredAt: z.string().datetime(),
  useFreeFunds: z.boolean().default(true),
  // Disabling release preserves every foreign slice. keepForeign is an extra
  // nominal margin above the remaining debt and firm deficit coverage.
  releaseExcess: z.boolean().default(true),
  keepForeign: amount.default("0"),
  exchange: z.object({ id: z.string().uuid(), amountFrom: amount.refine(value => /[1-9]/.test(value)) }).optional(),
});
export const cardPaymentApplyInput = cardPaymentPreviewInput.extend({
  previewToken: z.string().regex(/^[a-f0-9]{64}$/), clientMutationId: z.string().uuid(),
});
export type CardPaymentInput = z.infer<typeof cardPaymentPreviewInput>;
export type CardPaymentRequest = z.infer<typeof cardPaymentApplyInput>;
export const CARD_PAYMENT = "card_payment";
export const CARD_PAYMENT_REVERSAL = "card_payment_reversal";
export const CARD_PAYMENT_FX_LINK = "card_payment_fx_link";
