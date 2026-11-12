import { z } from "zod";
import { positiveMoneyString } from "@/lib/validators";

export const bucketCurrency = z.enum(["ARS", "USD"]);
const bucketMetadata = {
  monthlyTarget: positiveMoneyString.optional(),
  goalTarget: positiveMoneyString.optional(),
  goalDeadline: z.string().date().nullable().optional(),
  icon: z.string().optional(),
  color: z.string().optional(),
};

export const bucketCreateInput = z.object({ name: z.string().min(1), currency: bucketCurrency, ...bucketMetadata });
export const bucketUpdateInput = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).optional(),
  ...bucketMetadata,
});
export const bucketArchiveInput = z.object({ id: z.string().uuid() });
export const bucketDetailInput = z.object({ id: z.string().uuid() });
export const bucketFundInput = z.object({
  bucketId: z.string().uuid(),
  amount: positiveMoneyString,
  sourceCurrency: bucketCurrency.optional(),
  indicativeRate: positiveMoneyString.optional(),
});
export const bucketReassignInput = z.object({
  fromId: z.string().uuid(),
  toId: z.string().uuid(),
  amount: positiveMoneyString,
});
export const bucketWithdrawInput = z.object({
  bucketId: z.string().uuid(),
  sourceCurrency: bucketCurrency,
  amount: positiveMoneyString,
});
export const bucketConvertInput = z.object({
  bucketId: z.string().uuid(),
  sourceCurrency: bucketCurrency,
  amount: positiveMoneyString,
  rate: positiveMoneyString,
  fromAccountId: z.string().uuid(),
  toAccountId: z.string().uuid(),
});
export const bucketConvertPaymentSliceInput = z.object({
  bucketId: z.string().uuid(),
  sliceCurrency: bucketCurrency,
  amount: positiveMoneyString,
  rate: positiveMoneyString,
  fromAccountId: z.string().uuid(),
  toAccountId: z.string().uuid(),
});
export const bucketPaymentReleaseForeignSliceInput = z.object({
  bucketId: z.string().uuid(),
  sourceCurrency: bucketCurrency,
  amount: positiveMoneyString,
});
export const bucketPaymentReleasePreviewInput = z.object({
  bucketId: z.string().uuid(),
  sourceCurrency: bucketCurrency,
}).strict();
export const bucketPaymentReleaseInput = bucketPaymentReleasePreviewInput.extend({
  amount: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Usá un importe positivo con hasta 4 decimales.").pipe(positiveMoneyString),
  previewToken: z.string().regex(/^[a-f0-9]{64}$/),
  clientMutationId: z.string().uuid(),
}).strict();
export const bucketPaymentWithdrawExcessInput = z.object({
  bucketId: z.string().uuid(),
  amount: positiveMoneyString,
});
export const bucketPaymentCoverInput = z.object({
  bucketId: z.string().uuid(),
  amount: positiveMoneyString,
  fromBucketId: z.string().uuid().optional(),
});
