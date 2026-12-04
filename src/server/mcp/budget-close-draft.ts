import { budgetClosePreviewToolDefinition } from "./budget-close-preview";

const { protectedAccountIds, protectedBuckets, plan } = budgetClosePreviewToolDefinition.inputSchema.properties;

export const budgetCloseDraftToolDefinitions = [
  {
    name: "get_budget_close_draft",
    description: "Get the signed-in user's explicitly saved fixed plan and protection choices for their current local month. Read only. A draft with an issue cannot be used; never drop missing protection or default to none. Pass a usable draft.input explicitly to preview_budget_close; it is not used automatically.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "save_budget_close_draft",
    description: "Save only simulation inputs: the current local month's fixed budget plan and protection choices. Call only after the user explicitly asks to save these choices. Use expectedRevision null only for a first save, or the last reviewed revision for explicit replacement. Stale writes are rejected. Does not change a movement, allocation, rate, account balance or close any month.",
    inputSchema: {
      type: "object", additionalProperties: false,
      required: ["protectedAccountIds", "protectedBuckets", "plan", "expectedRevision"],
      properties: {
        protectedAccountIds, protectedBuckets, plan,
        expectedRevision: { anyOf: [{ type: "integer", minimum: 1, maximum: 2147483646 }, { type: "null" }] },
      },
    },
  },
];
