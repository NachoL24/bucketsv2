export const budgetCloseCutoffToolDefinition = {
  name: "get_budget_close_cutoff",
  description: "Read-only check of an already closed calendar month in the user's timezone (UTC, Etc/UTC, or verified Buenos Aires boundaries from 2010-01 to 2028-01). Unsupported zones and dates fail closed. Returns the exact local cutoff in UTC and counts for backdated corrections and next-month activity; no historical budget amounts, reset, ledger mutation or apply permission. A saved draft is not a reconciled snapshot.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["month"],
    properties: { month: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" } },
  },
};
