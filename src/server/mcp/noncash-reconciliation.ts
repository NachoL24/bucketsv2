const money = { type: "string", pattern: "^\\d{1,13}(?:\\.\\d{1,4})?$" };
const schema = {
  type: "object", additionalProperties: false,
  required: ["bucketId", "expenseIds", "receiptId", "priorPeriodReceipt", "creditOpening", "creditClosing", "label"],
  properties: {
    bucketId: { type: "string", format: "uuid" },
    expenseIds: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", format: "uuid" } },
    receiptId: { type: "string", format: "uuid", description: "Existing settled contact receipt. Does not create a new receipt." },
    priorPeriodReceipt: { ...money, description: "Part of that receipt attributable to earlier months, not to current costs." },
    creditOpening: { ...money, description: "Verified opening non-cash credit balance, in envelope currency." },
    creditClosing: { ...money, description: "Verified closing non-cash credit balance, in envelope currency." },
    label: { type: "string", minLength: 1, maxLength: 160 },
  },
};
export const noncashReconciliationTools = [
  { name: "preview_noncash_reconciliation", description: "Reconcile existing current-month expenses, a recorded contact receipt and a documented noncash credit change. Read-only. Shows personal cost, net bank outflow and adjustment to actual spending (not funding). Changes the expense report, not the envelope's cash-backed balance or funds available to assign.", inputSchema: schema },
  { name: "confirm_noncash_reconciliation", description: "Apply an authorized reconciliation with the exact input and reviewed preview token. Records only an audited envelope adjustment. No account legs, new receipt, funding, credit account or debt changes. Identical retries do not duplicate the adjustment.", inputSchema: {
    type: "object", additionalProperties: false, required: ["reconciliation", "previewToken"],
    properties: { reconciliation: schema, previewToken: { type: "string", pattern: "^[a-f0-9]{64}$" } },
  } },
];
