import { z } from "zod";
import type { FeatureClient } from "@/features/shared/client";
import type { FeatureHandlers } from "@/server/features/registry";
import { money } from "@/lib/money";
import type { MovementCreateCommand, MovementOptions } from "./command";

const decimalString = z.string().refine((value) => {
  try {
    return value.trim().length > 0 && money(value).isFinite();
  } catch {
    return false;
  }
}, "Expected a finite decimal string");
const positiveDecimalString = decimalString.refine((value) => {
  try {
    return money(value).gt(0);
  } catch {
    return false;
  }
}, "Expected a positive decimal string");

export const movementOptionsSchema: z.ZodType<MovementOptions> = z.object({
  accounts: z.array(z.object({
    id: z.string().uuid(),
    name: z.string(),
    type: z.enum(["bank", "wallet", "cash", "credit_card"]),
    currency: z.enum(["ARS", "USD"]),
  })),
  buckets: z.array(z.object({
    id: z.string().uuid(),
    name: z.string(),
    currency: z.enum(["ARS", "USD"]),
    firm: decimalString,
    reserves: z.record(decimalString).optional(),
    isPaymentBucket: z.boolean(),
  })),
  contacts: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  fxRateUsdArs: positiveDecimalString.nullable(),
  toAssign: z.array(z.object({ currency: z.string(), amount: decimalString })).optional(),
});

export type MovementRuleDecision = Awaited<ReturnType<FeatureHandlers["rulesPreview"]>>;
export type MovementFeatureClient = {
  options: () => Promise<MovementOptions>;
  create: (command: MovementCreateCommand) => Promise<Awaited<ReturnType<FeatureHandlers["movementCreate"]>>>;
  previewRules: (command: MovementCreateCommand) => Promise<MovementRuleDecision>;
};

/** Adds a narrow, shared typed boundary without changing legacy feature callers. */
export function createMovementFeatureClient(client: FeatureClient): MovementFeatureClient {
  return {
    options: async () => movementOptionsSchema.parse(await client.featureOptions({})),
    create: (command) => client.movementCreate(command),
    previewRules: (command) => client.rulesPreview(command),
  };
}
