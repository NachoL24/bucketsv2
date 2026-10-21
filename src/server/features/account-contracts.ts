import { z } from "zod";
import { nonNegativeMoneyString } from "@/lib/validators";

export const accountCreateInput = z.object({
  name: z.string().min(1),
  type: z.enum(["bank", "wallet", "cash"]),
  currency: z.enum(["ARS", "USD"]),
  groupKey: z.string().min(1).optional(),
  initialBalance: nonNegativeMoneyString.optional(),
});

export const accountCreateCreditCardInput = z.object({
  name: z.string().min(1),
  currency: z.enum(["ARS", "USD"]),
  paymentBucketName: z.string().min(1).optional(),
  groupKey: z.string().min(1).optional(),
});

export const accountUpdateInput = z.object({ id: z.string().uuid(), name: z.string().min(1) });
export const accountArchiveInput = z.object({ id: z.string().uuid() });
export const accountSetBalanceInput = z.object({
  id: z.string().uuid(),
  targetBalance: nonNegativeMoneyString,
});
export const accountDetailInput = z.object({ id: z.string().uuid() });
export const accountReconcileInput = z.object({
  id: z.string().uuid(),
  observedBalance: nonNegativeMoneyString,
  observedAt: z.coerce.date().optional(),
  notes: z.string().max(500).optional(),
});
