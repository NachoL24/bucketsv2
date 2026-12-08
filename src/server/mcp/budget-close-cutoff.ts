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
  description: "Read-only preview, for the prior month only, of resetting ordinary envelope carry. Compares independently reported cash balances, keeps recorded next-month activity and protected envelopes, and shows one budget balance before and after with debts and reimbursements carried separately. This preview cannot apply a close, save information, or move money. Do not infer protected IDs or balances. Pass [] for accountAnchors if no independently obtained balances are available; missing evidence is explicit. Credit statements are not required for cash accounts.",
  inputSchema: {
    type: "object", additionalProperties: false,
    required: ["month", "accountAnchors", "protectedAccountIds", "protectedBuckets"],
    properties: {
      month: budgetCloseCutoffToolDefinition.inputSchema.properties.month,
      accountAnchors: { ...budgetCloseCutoffToolDefinition.inputSchema.properties.accountAnchors, minItems: 0 },
      protectedAccountIds: { type: "array", maxItems: 100, uniqueItems: true,
        items: { type: "string", format: "uuid" } },
      protectedBuckets: { type: "array", maxItems: 100, items: {
        type: "object", additionalProperties: false, required: ["bucketId"],
        properties: { bucketId: { type: "string", format: "uuid" }, backingAccountId: { type: "string", format: "uuid" } },
      } },
    },
  },
};
