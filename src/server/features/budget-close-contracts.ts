import { z } from "zod";
import { agreedContactOffsetInput } from "./contact-offset-contract";

export const budgetCloseAmountPattern = "^-?[0-9]{1,18}(?:[.][0-9]{1,24})?$";
export const budgetCloseMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const envelopes = z.array(z.object({
  bucketId: z.string().uuid(), remaining: z.string().regex(new RegExp(budgetCloseAmountPattern)),
}).strict()).max(500);

export const budgetCloseProtectionInput = z.object({
  protectedAccountIds: z.array(z.string().uuid()).max(100),
  protectedBuckets: z.array(z.object({
    bucketId: z.string().uuid(), backingAccountId: z.string().uuid().optional(),
  }).strict()).max(100),
}).strict();

export const budgetClosePlanInput = z.object({
  currency: z.enum(["ARS", "USD"]), month: budgetCloseMonth, envelopes,
}).strict();

export const budgetClosePreviewInput = budgetCloseProtectionInput.extend({
  scenarioRateArsPerUsd: z.string().regex(/^[0-9]{1,10}(?:[.][0-9]{1,8})?$/).optional(),
  plan: budgetClosePlanInput.optional(),
  agreedContactOffset: agreedContactOffsetInput.optional(),
}).strict();

export const saveBudgetCloseDraftInput = budgetCloseProtectionInput.extend({
  plan: budgetClosePlanInput,
  // null asserts there is no draft yet. A revision guards explicit replacements.
  expectedRevision: z.number().int().positive().max(2147483646).nullable(),
}).strict();
export const budgetCloseDraftSnapshotInput = budgetCloseProtectionInput.extend({ envelopes }).strict();
