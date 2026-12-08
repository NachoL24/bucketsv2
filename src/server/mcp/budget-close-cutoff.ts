import { historicalBalancePattern } from "../services/historical-account-anchors";

export const budgetCloseCutoffToolDefinition = {
  name: "get_budget_close_cutoff",
  description: "Read-only check of an already closed calendar month in the user's timezone (UTC, Etc/UTC, or verified Buenos Aires boundaries from 2010-01 to 2028-01). Unsupported zones and dates fail closed. Returns the exact local cutoff in UTC and counts for backdated corrections and next-month activity; optional reconstruct returns native-currency historical ledger diagnostics including linked card statement activity, not a reconciled snapshot or permission to apply a close. Optional accountAnchors compares independently supplied opening and closing native balances with the ledger; it does not save evidence or enable closing. Optional openingPlan simulates per-envelope opening and following-month allocations without FX. A saved draft is not a reconciled snapshot.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["month"],
    properties: { month: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" }, reconstruct: { type: "boolean" },
      openingPlan: {
        type: "object", additionalProperties: false, required: ["protectedBucketIds"],
        properties: { protectedBucketIds: { type: "array", maxItems: 500, uniqueItems: true,
          items: { type: "string", format: "uuid" } } },
      },
      accountAnchors: {
        type: "array", minItems: 1, maxItems: 500,
        items: {
          type: "object", additionalProperties: false, required: ["accountId", "currency"],
          properties: {
            accountId: { type: "string", format: "uuid" },
            currency: { type: "string", enum: ["ARS", "USD"] },
            opening: { type: "string", pattern: historicalBalancePattern, description: "External native balance at the start of the month." },
            closing: { type: "string", pattern: historicalBalancePattern, description: "External native balance at the end of the month." },
          },
        },
      },
    },
  },
};


export const budgetMonthCloseCandidateToolDefinition = {
  name: "preview_budget_month_close_candidate",
  description: "Read-only preview, for the prior month only, of resetting ordinary envelope carry. Optionally compares independently reported cash balances, keeps recorded next-month activity and protected envelopes, and shows one budget balance before and after with debts and reimbursements carried separately. This preview cannot apply a close, save information, or move money. When canApply is true, show the snapshot and request explicit approval before calling confirm_budget_month_close. Do not infer protected IDs or balances. Omit accountAnchors unless independently obtained balances are available. Missing or mismatched cash references are diagnostic only and never modify account balances. Only credit cards have statement cycles. Use fundingResolution only for choices supported by the owner or their confirmed funding history. Include one choice per flagged envelope; prior_deficit removes up to the same-currency deficit, keeping the rest. Preserve posted card coverage only as an explicit choice.",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: ["month", "protectedAccountIds", "protectedBuckets"],
    properties: {
      month: budgetCloseCutoffToolDefinition.inputSchema.properties.month,
      accountAnchors: { ...budgetCloseCutoffToolDefinition.inputSchema.properties.accountAnchors, minItems: 0 },
      fundingResolution: {
        type: "object", additionalProperties: false, required: ["preservePostedCardCoverage", "allocations"],
        properties: {
          preservePostedCardCoverage: { type: "boolean" },
          allocations: { type: "array", maxItems: 500, items: {
            type: "object", additionalProperties: false, required: ["bucketId", "use"],
            properties: { bucketId: { type: "string", format: "uuid" }, use: { type: "string", enum: ["new_funding", "prior_deficit"] } },
          } },
        },
      },
      protectedAccountIds: { type: "array", maxItems: 100, uniqueItems: true,
        items: { type: "string", format: "uuid" } },
      protectedBuckets: { type: "array", maxItems: 100, items: {
        type: "object", additionalProperties: false, required: ["bucketId"],
        properties: { bucketId: { type: "string", format: "uuid" }, backingAccountId: { type: "string", format: "uuid" } },
      } },
    },
  },
};


const protectionSchema = {
  type: "object", additionalProperties: false, required: ["protectedAccountIds", "protectedBuckets"],
  properties: {
    protectedAccountIds: budgetMonthCloseCandidateToolDefinition.inputSchema.properties.protectedAccountIds,
    protectedBuckets: budgetMonthCloseCandidateToolDefinition.inputSchema.properties.protectedBuckets,
  },
};

export const budgetResetNowToolDefinitions = [
  {
    name: "preview_budget_reset_now",
    description: "Read-only preview of restarting ordinary envelopes from the current ledger. Keeps protected funds and installment backing, without changing actual balances or closing historical periods. Show the before and after to the user and ask for explicit approval before calling confirm_budget_reset_now. Do not invent protection settings.",
    inputSchema: protectionSchema,
  },
  {
    name: "confirm_budget_reset_now",
    description: "Writes a permanent dated budget adjustment, at most once per local month, without changing real balances or payments. Only after the user explicitly approves the specific preview, explain that corrections to restarted envelopes must be dated after the reset, and pass the same protection, quotedAt and revision and confirm=true. An expired or changed quote requires a fresh preview and approval; do not retry with a different quote on your own.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["protection", "quotedAt", "revision", "confirm"],
      properties: {
        protection: protectionSchema, quotedAt: { type: "string", format: "date-time" },
        revision: { type: "string", pattern: "^[a-f0-9]{64}$" }, confirm: { type: "boolean", const: true },
      },
    },
  },
];

export const confirmBudgetMonthCloseToolDefinition = {
  name: "confirm_budget_month_close",
  description: "Apply the exact reviewed historical monthly close. Requires explicit user approval of the current preview, the same plan and previewHash, and confirm=true. Before approval explain that earlier monetary movements and funding will be locked. A changed preview requires new user approval; an identical retry returns the same receipt. Does not move money or pay cards.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["plan", "previewHash", "confirm"],
    properties: {
      plan: budgetMonthCloseCandidateToolDefinition.inputSchema,
      previewHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
      confirm: { type: "boolean", const: true },
    },
  },
};
