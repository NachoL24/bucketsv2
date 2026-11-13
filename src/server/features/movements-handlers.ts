import { previewCardPayment, applyCardPayment, reverseCardPayment, cardPaymentExchanges } from "@/server/services/card-payment";
import { createInput } from "@/server/trpc/routers/movement";
import { createMovement } from "@/server/services/movements";
import { deleteMovement } from "@/server/services/movement-delete";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { fxSelectionSchema } from "@/lib/fx-allocation";
import { allocateExchange, previewExchangeAllocation, reverseExchangeAllocation } from "@/server/services/fx-allocation";
import { correctPaymentMethod, paymentCorrectionOptions, previewPaymentCorrection } from "@/server/services/payment-method-correction";

const movementDeleteInput = z.object({ id: z.string().uuid() });

export function movementHandlers(db: PrismaClient, userId: string) {
  return {
    cardPaymentPreview: (input: unknown) => previewCardPayment(db, userId, input),
    cardPaymentApply: (input: unknown) => applyCardPayment(db, userId, input),
    cardPaymentReverse: (input: unknown) => reverseCardPayment(db, userId, input),
    cardPaymentExchanges: (input: unknown) => cardPaymentExchanges(db, userId, input),
    paymentCorrectionOptions: (input: unknown) => paymentCorrectionOptions(db, userId, input),
    paymentCorrectionPreview: (input: unknown) => previewPaymentCorrection(db, userId, input),
    paymentCorrectionApply: (input: unknown) => correctPaymentMethod(db, userId, input),
    exchangeAllocationPreview: async (input: unknown) => previewExchangeAllocation(db, userId, z.object({ exchangeId: z.string().uuid(), selections: z.array(fxSelectionSchema).max(50).default([]) }).parse(input)),
    exchangeAllocationApply: async (input: unknown) => allocateExchange(db, userId, z.object({ exchangeId: z.string().uuid(), requestId: z.string().uuid(), selections: z.array(fxSelectionSchema).min(1).max(50) }).parse(input)),
    exchangeAllocationReverse: async (input: unknown) => reverseExchangeAllocation(db, userId, z.object({ receiptId: z.string().uuid() }).parse(input).receiptId),
    movementCreate: async (input: unknown) => {
      const command = createInput.parse(input);
      return createMovement(db, userId, command, {
        source: command.origin ?? "web",
      });
    },
    movementDelete: async (input: unknown) => {
      const { id } = movementDeleteInput.parse(input);
      return deleteMovement(db, userId, id);
    },
  };
}
