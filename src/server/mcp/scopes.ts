/** Explicit allow-list: new/unknown tools fail closed as write operations. */
export const READ_ONLY_TOOLS = new Set([
  "get_wealth",
  "preview_budget_reimbursements", "preview_fixed_budget_funding", "list_card_cycles", "list_reimbursement_confirmations",
  "preview_contact_budget_offset", "list_contact_budget_offsets",
  "preview_noncash_reconciliation", "find_receipt_contact", "preview_contact_receipt", "preview_contact_payment",
  "preview_budget_close", "get_budget_close_draft", "get_budget_close_cutoff", "preview_budget_month_close_candidate", "preview_budget_reset_now",
  "list_purchase_refunds", "preview_movement_rules", "get_overview", "get_spendable_budget", "list_accounts", "get_account_detail", "list_buckets",
  "get_bucket_detail", "list_movements", "list_recoveries", "list_recurrent_rules",
  "list_reminders", "list_installment_series",
  "get_payment_correction_options", "preview_payment_correction",
  "preview_exchange_allocation", "preview_payment_reserve_release", "preview_card_payment", "list_card_payment_exchanges",
]);

export function requiredToolScope(name: string): "buckets:read" | "buckets:write" {
  return READ_ONLY_TOOLS.has(name) ? "buckets:read" : "buckets:write";
}

export class InsufficientMcpScopeError extends Error {
  constructor(public readonly scope: string) {
    super(`The tool requires ${scope} permission.`);
    this.name = "InsufficientMcpScopeError";
  }
}

export function assertToolScope(name: string, scopes?: readonly string[]): void {
  // Undefined is reserved for existing API-key/stdio callers. OAuth always supplies scopes.
  const required = requiredToolScope(name);
  if (scopes && !scopes.includes(required)) throw new InsufficientMcpScopeError(required);
}
