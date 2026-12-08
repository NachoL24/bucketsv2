/* eslint-disable @typescript-eslint/no-explicit-any */
import { reimbursementConfirmationTools, handleReimbursementConfirmationTool } from "./reimbursement-confirmations";
import { cardStatementTools, handleCardStatementTool } from "./card-statements";
import { contactBudgetOffsetToolDefinitions, handleContactBudgetOffsetTool } from "./contact-budget-offsets";
import { contactReceiptTools, handleContactReceiptTool } from "./contact-receipts";
import { budgetCloseCutoffToolDefinition, budgetMonthCloseCandidateToolDefinition } from "./budget-close-cutoff";
import { previewBudgetMonthCloseCandidate } from "../services/budget-month-close-candidate";
import { getBudgetCloseCutoff } from "../services/budget-close-cutoff";
import { budgetCloseDraftToolDefinitions } from "./budget-close-draft";
import { getBudgetCloseDraft, saveBudgetCloseDraft } from "../services/budget-close-draft";
import { budgetClosePreviewToolDefinition, getBudgetClosePreview } from "./budget-close-preview";
import { budgetReimbursementProjectionToolDefinition, previewBudgetReimbursements } from "./budget-reimbursement-projection";
import { archiveAccount } from "../services/account-archive";
import { exchangeAllocationToolDefinitions, handleExchangeAllocationToolCall } from "./exchange-allocations";
import { cardPaymentToolDefinitions, handleCardPaymentToolCall } from "./card-payment";
import { createPurchaseRefund, listPurchaseRefunds, purchaseRefundInput, purchaseRefundListInput } from "../services/purchase-refunds";
import { previewRules } from "@/server/features/rules";
import { createInput } from "@/server/trpc/routers/movement";
import Decimal from "decimal.js";
import type { PrismaClient, Currency } from "@prisma/client";
import { assertToolScope } from "./scopes";
import { previewPaymentRelease, releasePaymentReserve } from "../services/payment-reserve-release";
import { handleInstallmentToolCall, installmentToolDefinitions } from "./installments";

import { money } from "../../lib/money";
import { computeNextRun } from "../../lib/dates";
import { getSpendableBudget, spendableBudgetToolDefinition } from "./spendable-budget";
import { getOverview } from "../services/overview";
import { createCreditCard } from "../services/credit-cards";
import { adjustmentMovementData, CreateMovementInput, createMovement } from "../services/movements";
import { currentPeriodStart } from "../services/buckets";
import { bucketHistory } from "../services/bucket-history";
import { bucketSliceEffects, bucketAvailableFromSlices, combineSlices, LEG_SELECT, toLeg } from "../services/balances";
import { accountBalanceFor, bucketSlicesFor } from "../services/bucket-queries";
import { convertReservation } from "../services/reservations";
import { convertPaymentSlice, paymentReleaseForeignSlice, paymentWithdrawExcess, paymentCover } from "../services/payment-bucket";
import { confirmReminder, skipReminder } from "../services/recurrent-rules";
import { listRecoveries, settleRecovery } from "../services/recoveries";
import { deleteMovement } from "../services/movement-delete";
import { correctPaymentMethod, paymentCorrectionOptions, previewPaymentCorrection } from "../services/payment-method-correction";

// ─── Tool Definitions & Schemas ──────────────────────────────────────────────

export const toolDefinitions = [
  ...cardStatementTools,
  ...reimbursementConfirmationTools,
  budgetReimbursementProjectionToolDefinition,
  budgetClosePreviewToolDefinition,
  ...budgetCloseDraftToolDefinitions,
  ...contactBudgetOffsetToolDefinitions,
  ...contactReceiptTools,
  budgetCloseCutoffToolDefinition,
  budgetMonthCloseCandidateToolDefinition,
  ...installmentToolDefinitions,
  spendableBudgetToolDefinition,
  ...cardPaymentToolDefinitions,
  ...exchangeAllocationToolDefinitions,
  {
    name: "preview_payment_reserve_release",
    description: "Preview the maximum foreign-currency card reserve that can be released to unallocated funds while retaining coverage at the user's explicit reference rate. Returns nominal debt/reserves, estimated coverage, maxRelease and previewToken. Read only; not an exchange or card payment. Missing FX prevents estimated release but not release when same-currency funds already cover debt.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      bucketId: { type: "string", format: "uuid" },
      sourceCurrency: { type: "string", enum: ["ARS", "USD"] },
    }, required: ["bucketId", "sourceCurrency"] },
  },
  {
    name: "release_payment_reserve",
    description: "Apply a reviewed foreign reserve release, up to the current preview maxRelease, in source-currency units. Requires previewToken and stable clientMutationId; retry the identical payload/key if the response was lost. A stale preview must be reviewed again. Reference FX coverage is estimated, not guaranteed at conversion. Changes only budget allocation: no accounts, debt, exchange or payment. Immutable audit receipt; no automatic undo.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      bucketId: { type: "string", format: "uuid" },
      sourceCurrency: { type: "string", enum: ["ARS", "USD"] },
      amount: { type: "string", pattern: "^\\d{1,14}(?:\\.\\d{1,4})?$", description: "Positive amount in source currency, at most 4 decimals and no greater than preview maxRelease" },
      previewToken: { type: "string", pattern: "^[a-f0-9]{64}$" },
      clientMutationId: { type: "string", format: "uuid" },
    }, required: ["bucketId", "sourceCurrency", "amount", "previewToken", "clientMutationId"] },
  },
  {
    name: "refund_purchase",
    description: "Record an actually credited merchant refund linked to an expense or credit_expense. Reduces original card debt (can leave credit) or credits original cash/bank account. Explicit contactAmount adjusts shared recoveries, preserves past receipts, and records money owed back to the contact if necessary. Does not create income, collect from a contact, automatically fund categories or release card reserves. Amounts use the original account currency. Required stable clientMutationId makes identical retries safe; list_purchase_refunds before retrying with another key. Immutable: cannot delete or edit this refund or its original purchase.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      purchaseId: { type: "string", format: "uuid" },
      amount: { type: "string", description: "Total positive refund in original purchase currency, up to 4 decimals" },
      contactAmount: { type: "string", description: "Part of this refund belonging to the contact, 0 for personal purchases. May differ from original cart split; must not exceed original contact share minus previous refunds." },
      occurredAt: { type: "string", format: "date-time", description: "Actual credit date/time with timezone offset" },
      description: { type: "string", minLength: 1, maxLength: 500 },
      clientMutationId: { type: "string", format: "uuid" },
    }, required: ["purchaseId", "amount", "contactAmount", "occurredAt", "description", "clientMutationId"] },
  },
  {
    name: "list_purchase_refunds", description: "List recorded merchant refunds and retry keys for one original purchase. Refunds are not new purchases or contact receipts.",
    inputSchema: { type: "object", additionalProperties: false, properties: { purchaseId: { type: "string", format: "uuid" } }, required: ["purchaseId"] },
  },
  { name: "preview_movement_rules", description: "Preview matching categorization rules without creating a movement. A proposal/ignore rule requires explicit confirmedRuleId or ruleMode=bypass on create_movement.", inputSchema: { type: "object", properties: { movement: { type: "object", description: "The complete create_movement payload to preview" } }, required: ["movement"] } },
  {
    name: "get_overview",
    description: "Get full financial overview: account balances, credit card debts, bucket budgets and available balances, 'Para asignar' unallocated funds in ARS and USD, and the reference USD/ARS exchange rate.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "set_fx_rate",
    description: "Set the user's reference USD/ARS exchange rate.",
    inputSchema: {
      type: "object",
      properties: {
        rate: { type: "string", description: "Exchange rate (pesos per dollar, positive number string)" },
      },
      required: ["rate"],
    },
  },
  {
    name: "list_accounts",
    description: "List all active accounts with their current balances, types (bank, wallet, cash, credit_card), and currencies.",
    inputSchema: {
      type: "object",
      properties: {
        currency: { type: "string", enum: ["ARS", "USD"], description: "Optional filter by currency" },
      },
    },
  },
  {
    name: "create_account",
    description: "Create a standard bank, wallet, or cash account with an optional initial balance.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Account name (e.g. Santander, Cash, Lemon)" },
        type: { type: "string", enum: ["bank", "wallet", "cash"], description: "Account type" },
        currency: { type: "string", enum: ["ARS", "USD"], description: "Account currency" },
        initialBalance: { type: "string", description: "Optional initial balance (e.g. '50000')" },
        groupKey: { type: "string", description: "Optional group key for grouping accounts" },
      },
      required: ["name", "type", "currency"],
    },
  },
  {
    name: "create_credit_card",
    description: "Create a credit card account, which automatically provisions and links its payment reserve bucket.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Credit card name (e.g. Visa Galicia)" },
        currency: { type: "string", enum: ["ARS", "USD"], description: "Card currency" },
        paymentBucketName: { type: "string", description: "Optional custom name for the linked payment bucket" },
        groupKey: { type: "string", description: "Optional group key" },
      },
      required: ["name", "currency"],
    },
  },
  {
    name: "update_account",
    description: "Update the name of an existing account.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Account ID to update" },
        name: { type: "string", description: "New account name" },
      },
      required: ["id", "name"],
    },
  },
  {
    name: "archive_account",
    description: "Archive an account. For credit cards, pending balance/debt must be zero before archiving.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Account ID to archive" },
      },
      required: ["id"],
    },
  },
  {
    name: "set_account_balance",
    description: "Reconcile account balance: specify the real actual balance, and Buckets will compute and record the delta adjustment automatically.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Account ID to reconcile" },
        targetBalance: { type: "string", description: "Real target balance (non-negative number string)" },
      },
      required: ["id", "targetBalance"],
    },
  },
  {
    name: "get_account_detail",
    description: "Get detailed account statement including current balance and full chronological movement history.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Account ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "list_buckets",
    description: "List all budget envelopes/buckets with their available amounts, targets, and currencies.",
    inputSchema: {
      type: "object",
      properties: {
        currency: { type: "string", enum: ["ARS", "USD"], description: "Optional filter by currency" },
      },
    },
  },
  {
    name: "create_bucket",
    description: "Create a budget bucket/envelope.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Bucket name (e.g. Groceries, Rent, Vacation)" },
        currency: { type: "string", enum: ["ARS", "USD"], description: "Bucket currency" },
        monthlyTarget: { type: "string", description: "Optional monthly budget target amount" },
        goalTarget: { type: "string", description: "Optional savings goal target amount" },
        goalDeadline: { type: "string", description: "Optional goal deadline date (YYYY-MM-DD)" },
        icon: { type: "string", description: "Optional icon identifier" },
        color: { type: "string", description: "Optional color hex or name" },
      },
      required: ["name", "currency"],
    },
  },
  {
    name: "update_bucket",
    description: "Update budget bucket details: name, monthly target, savings goal, deadline, icon, or color.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Bucket ID to update" },
        name: { type: "string", description: "Optional new bucket name" },
        monthlyTarget: { type: "string", description: "Optional monthly budget target" },
        goalTarget: { type: "string", description: "Optional savings goal target" },
        goalDeadline: { type: "string", description: "Optional goal deadline date (YYYY-MM-DD)" },
        icon: { type: "string", description: "Optional icon identifier" },
        color: { type: "string", description: "Optional color hex" },
      },
      required: ["id"],
    },
  },
  {
    name: "archive_bucket",
    description: "Archive a budget bucket/envelope (credit card payment buckets must be archived along with their credit card).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Bucket ID to archive" },
      },
      required: ["id"],
    },
  },
  {
    name: "get_bucket_detail",
    description: "Get comprehensive bucket details: available balance, firm balance, foreign currency reserve slices, credit card debt (if linked), monthly history breakdown, and associated movements.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Bucket ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "fund_bucket",
    description: "Allocate money to a bucket for the current monthly period (envelope budgeting). Supports multi-currency funding with an indicative rate.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "ID of the bucket to fund" },
        amount: { type: "string", description: "Amount to allocate (positive number string)" },
        sourceCurrency: { type: "string", enum: ["ARS", "USD"], description: "Currency being allocated from (defaults to bucket currency)" },
        indicativeRate: { type: "string", description: "Exchange rate ARS per USD if allocating cross-currency" },
      },
      required: ["bucketId", "amount"],
    },
  },
  {
    name: "reassign_bucket_funds",
    description: "Move allocated budget funds from one bucket to another in the current month without affecting 'Para asignar'.",
    inputSchema: {
      type: "object",
      properties: {
        fromBucketId: { type: "string", description: "Source bucket ID" },
        toBucketId: { type: "string", description: "Destination bucket ID" },
        amount: { type: "string", description: "Amount to reallocate (positive string)" },
      },
      required: ["fromBucketId", "toBucketId", "amount"],
    },
  },
  {
    name: "withdraw_bucket_funds",
    description: "Withdraw funds from a bucket for the current month and return them to 'Para asignar' unallocated funds. Supports withdrawing the firm bucket currency or any foreign currency reserve slice (e.g. withdrawing USD from an ARS bucket).",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Bucket ID" },
        amount: { type: "string", description: "Amount to withdraw (positive number string)" },
        sourceCurrency: {
          type: "string",
          enum: ["ARS", "USD"],
          description: "Currency to withdraw (ARS or USD). Defaults to bucket currency. IMPORTANT: If the bucket contains foreign currency reserve slices (e.g. USD reserves in an ARS bucket), you MUST explicitly pass sourceCurrency='USD' to withdraw the dollars back to 'Para asignar (USD)'.",
        },
      },
      required: ["bucketId", "amount"],
    },
  },
  {
    name: "convert_bucket_reservation",
    description: "Convert a foreign currency budget reservation into firm bucket currency via an actual currency exchange.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Bucket ID" },
        sourceCurrency: { type: "string", enum: ["ARS", "USD"], description: "Origin reservation currency (e.g. USD)" },
        amount: { type: "string", description: "Amount in source currency to convert" },
        rate: { type: "string", description: "Exchange rate (bucket currency units per source currency unit)" },
        fromAccountId: { type: "string", description: "Source account ID (source currency)" },
        toAccountId: { type: "string", description: "Destination account ID (bucket currency)" },
      },
      required: ["bucketId", "sourceCurrency", "amount", "rate", "fromAccountId", "toAccountId"],
    },
  },
  {
    name: "convert_payment_slice",
    description: "Convert a foreign currency slice in a credit card payment bucket to firm currency via a real currency exchange.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Payment bucket ID" },
        sliceCurrency: { type: "string", enum: ["ARS", "USD"], description: "Slice currency to convert" },
        amount: { type: "string", description: "Amount in slice currency" },
        rate: { type: "string", description: "Exchange rate" },
        fromAccountId: { type: "string", description: "Source account ID" },
        toAccountId: { type: "string", description: "Destination account ID" },
      },
      required: ["bucketId", "sliceCurrency", "amount", "rate", "fromAccountId", "toAccountId"],
    },
  },
  {
    name: "release_payment_foreign_slice",
    description: "Release an unneeded foreign-currency reserve slice from a card payment bucket back to 'Para asignar' in that source currency. Only allowed after the card debt is fully covered by firm funds.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Payment bucket ID" },
        sourceCurrency: { type: "string", enum: ["ARS", "USD"], description: "Foreign reserve currency to release" },
        amount: { type: "string", description: "Amount in the foreign reserve currency" },
      },
      required: ["bucketId", "sourceCurrency", "amount"],
    },
  },
  {
    name: "payment_withdraw_excess",
    description: "Withdraw excess payment reserve funds from a credit card payment bucket when the firm reserve exceeds the current card debt.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Payment bucket ID" },
        amount: { type: "string", description: "Amount to withdraw (up to firm - debt)" },
      },
      required: ["bucketId", "amount"],
    },
  },
  {
    name: "payment_cover",
    description: "Cover a payment reserve deficit in a credit card bucket from another bucket or unallocated 'Para asignar' funds.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: { type: "string", description: "Payment bucket ID needing cover" },
        amount: { type: "string", description: "Amount to cover (up to debt - firm)" },
        fromBucketId: { type: "string", description: "Optional source bucket ID (if omitted, covers from 'Para asignar')" },
      },
      required: ["bucketId", "amount"],
    },
  },
  {
    name: "create_movement",
    description: "Record a financial movement, including a contact-paid shared expense that affects only your bucket share and contact balance.",
    inputSchema: {
      type: "object",
      properties: {
        confirmedRuleVersion: { type: "string", description: "Exact chosen.version timestamp returned by preview_movement_rules" },
        confirmedRuleId: { type: "string", description: "Explicitly accept the rule returned by preview_movement_rules" },
        ruleMode: { type: "string", enum: ["bypass"], description: "Explicitly retain caller values instead of a rule" },
        type: {
          type: "string",
          enum: ["income", "expense", "contact_expense", "transfer", "exchange", "bucket_transfer", "credit_expense", "credit_payment"],
          description: "Type of movement",
        },
        accountFromId: { type: "string", description: "Source account ID (for expense, transfer, exchange, credit_payment)" },
        accountToId: { type: "string", description: "Destination account or credit card ID (for income, transfer, exchange, credit_expense, credit_payment)" },
        bucketId: { type: "string", description: "Category bucket ID (for expense, credit_expense, or contact_expense)" },
        contactId: { type: "string", description: "Canonical contact ID required for contact_expense" },
        bucketFromId: { type: "string", description: "Source bucket ID (for bucket_transfer)" },
        bucketToId: { type: "string", description: "Destination bucket ID (for bucket_transfer)" },
        amount: { type: "string", description: "Amount (for transfer, bucket_transfer, credit_payment)" },
        amountFrom: { type: "string", description: "Amount from (for expense, exchange)" },
        amountTo: { type: "string", description: "Amount to (for income, exchange, credit_expense)" },
        bucketAmount: { type: "string", description: "Optional split amount applied to the bucket if different from transaction total" },
        rate: { type: "string", description: "Exchange rate if transaction crosses currencies" },
        occurredAt: { type: "string", description: "ISO date-time when transaction occurred (defaults to now)" },
        description: { type: "string", description: "Transaction description/note" },
        sharedWith: { type: "string", description: "Person or reference to recover money from for a shared expense" },
      },
      required: ["type"],
    },
  },
  {
    name: "list_movements",
    description: "List recent ledger movements with optional limits.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Maximum number of records to return (default 50, max 100)" },
      },
    },
  },
  {
    name: "get_payment_correction_options",
    description: "List the authenticated user's active credit cards in the expense's currency for a debit-to-card correction. Then call preview_payment_correction to validate eligibility and review balances before applying. Does not change the expense.",
    inputSchema: {
      type: "object",
      properties: {
        movementId: { type: "string", format: "uuid", description: "Existing debit expense ID" },
      },
      required: ["movementId"],
      additionalProperties: false,
    },
  },
  {
    name: "preview_payment_correction",
    description: "Preview an audited debit-expense to credit-card correction without writing financial records. Returns a snapshot and the bank, card debt and payment-reserve effects. Preserves the original expense, category share, recoveries and receipts. Review this preview before correct_payment_method; obtain a new preview if the balances or expense change.",
    inputSchema: {
      type: "object",
      properties: {
        movementId: { type: "string", format: "uuid", description: "Existing debit expense ID" },
        cardId: { type: "string", format: "uuid", description: "Target card ID from get_payment_correction_options" },
      },
      required: ["movementId", "cardId"],
      additionalProperties: false,
    },
  },
  {
    name: "correct_payment_method",
    description: "Apply the reviewed debit-to-card correction atomically using the snapshot from preview_payment_correction. Changes accounting records, not bank transfers; preserves the original expense ID, category share, recoveries and real receipts, and records an audit. Requires a reason and a stable clientMutationId UUID: reuse the identical arguments and UUID after an uncertain response to avoid duplicates. A stale preview requires a new preview and a new UUID. There is no automatic undo. Do not delete and recreate the expense.",
    inputSchema: {
      type: "object",
      properties: {
        movementId: { type: "string", format: "uuid", description: "Reviewed debit expense ID" },
        cardId: { type: "string", format: "uuid", description: "Reviewed target credit card ID" },
        snapshot: { type: "string", minLength: 64, maxLength: 64, description: "Exact snapshot returned by preview_payment_correction" },
        reason: { type: "string", minLength: 1, maxLength: 500, description: "Nonblank reason for correcting the payment method" },
        clientMutationId: { type: "string", format: "uuid", description: "Stable correction UUID; reuse only for retries of the identical request" },
      },
      required: ["movementId", "cardId", "snapshot", "reason", "clientMutationId"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_movement",
    description: "Delete an existing ledger movement by ID.",
    inputSchema: {
      type: "object",
      properties: {
        movementId: { type: "string", description: "ID of the movement to delete" },
      },
      required: ["movementId"],
    },
  },
  {
    name: "list_recoveries",
    description: "List pending, settled, or cancelled amounts to recover from shared expenses.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: ["open", "settled", "cancelled"], description: "Optional status filter; defaults to open" } },
    },
  },
  {
    name: "settle_recovery",
    description: "Register a recovery once; reserve collected credit-card recoveries up to the total coverage shortfall including foreign slices at the reference rate. Returns reservedAmount, unallocatedAmount and allocationReason. Without a reference rate for foreign slices, leaves the receipt unallocated. Reuse clientMutationId only when retrying the identical receipt.",
    inputSchema: {
      type: "object",
      properties: {
        recoveryId: { type: "string", description: "Pending recovery ID" },
        clientMutationId: { type: "string", format: "uuid", description: "Stable receipt UUID; reuse for retries, use a new UUID for each distinct partial collection" },
        amount: { type: "string", description: "Amount received" },
        accountToId: { type: "string", description: "Real account where the money was received" },
        description: { type: "string", description: "Optional note" },
      },
      required: ["recoveryId", "amount", "accountToId", "clientMutationId"],
    },
  },
  {
    name: "list_recurrent_rules",
    description: "List recurring payment and reminder rules configured in Buckets.",
    inputSchema: {
      type: "object",
      properties: {
        activeOnly: { type: "boolean", description: "Whether to only return active rules (default true)" },
      },
    },
  },
  {
    name: "create_recurrent_rule",
    description: "Create a recurring payment rule (monthly or weekly) that generates pending reminders.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Rule description (e.g. Rent, Netflix)" },
        amountExpected: { type: "string", description: "Expected amount (positive number string)" },
        currency: { type: "string", enum: ["ARS", "USD"], description: "Currency" },
        accountId: { type: "string", description: "Account ID to debit" },
        bucketId: { type: "string", description: "Category bucket ID" },
        frequency: { type: "string", enum: ["monthly", "weekly"], description: "Schedule frequency" },
        dayOfMonth: { type: "number", description: "Day of month (1-31) if frequency is monthly" },
        dayOfWeek: { type: "number", description: "Day of week (0=Sunday, 6=Saturday) if frequency is weekly" },
      },
      required: ["name", "amountExpected", "currency", "accountId", "bucketId", "frequency"],
    },
  },
  {
    name: "update_recurrent_rule",
    description: "Update an existing recurring payment rule.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Rule ID to update" },
        name: { type: "string", description: "Rule description" },
        amountExpected: { type: "string", description: "Expected amount" },
        currency: { type: "string", enum: ["ARS", "USD"], description: "Currency" },
        accountId: { type: "string", description: "Account ID to debit" },
        bucketId: { type: "string", description: "Category bucket ID" },
        frequency: { type: "string", enum: ["monthly", "weekly"], description: "Schedule frequency" },
        dayOfMonth: { type: "number", description: "Day of month (1-31) if frequency is monthly" },
        dayOfWeek: { type: "number", description: "Day of week (0=Sunday, 6=Saturday) if frequency is weekly" },
        active: { type: "boolean", description: "Whether the rule is active" },
      },
      required: ["id", "name", "amountExpected", "currency", "accountId", "bucketId", "frequency"],
    },
  },
  {
    name: "archive_recurrent_rule",
    description: "Deactivate an existing recurring payment rule.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Rule ID to deactivate" },
      },
      required: ["id"],
    },
  },
  {
    name: "list_reminders",
    description: "List pending or past recurring reminders.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["pending", "confirmed", "skipped"], description: "Filter by status (default: pending)" },
      },
    },
  },
  {
    name: "confirm_reminder",
    description: "Confirm a pending reminder to register the movement, optionally providing an adjusted actual amount.",
    inputSchema: {
      type: "object",
      properties: {
        reminderId: { type: "string", description: "ID of the pending reminder" },
        amount: { type: "string", description: "Optional adjusted actual amount (e.g. '12500')" },
      },
      required: ["reminderId"],
    },
  },
  {
    name: "skip_reminder",
    description: "Skip a pending reminder without registering a movement.",
    inputSchema: {
      type: "object",
      properties: {
        reminderId: { type: "string", description: "ID of the pending reminder to skip" },
      },
      required: ["reminderId"],
    },
  },
];

// ─── Tool Dispatcher ─────────────────────────────────────────────────────────

export async function handleToolCall(
  db: PrismaClient,
  userId: string,
  toolName: string,
  args: Record<string, any> = {},
  scopes?: readonly string[],
): Promise<any> {
  assertToolScope(toolName, scopes);
  switch (toolName) {
    case "list_reimbursement_confirmations":
    case "save_reimbursement_confirmation": return handleReimbursementConfirmationTool(db, userId, toolName, args);
    case "list_card_cycles":
    case "save_card_cycle": return handleCardStatementTool(db, userId, toolName, args);
    case "preview_budget_reimbursements": return previewBudgetReimbursements(db, userId, args);
    case "preview_budget_close": return getBudgetClosePreview(db, userId, args);
    case "get_budget_close_cutoff": return getBudgetCloseCutoff(db, userId, args);
    case "preview_budget_month_close_candidate": return previewBudgetMonthCloseCandidate(db, userId, args);
    case "get_budget_close_draft": return getBudgetCloseDraft(db, userId);
    case "save_budget_close_draft": return saveBudgetCloseDraft(db, userId, args);
    case "convert_expense_to_installments":
    case "list_installment_series":
    case "create_installment_series":
    case "confirm_installment":
    case "change_installment_date":
    case "accelerate_installment_series":
    case "cancel_installment_series":
      return handleInstallmentToolCall(db, userId, toolName, args);
    case "preview_movement_rules": return previewRules(db, userId, createInput.parse(args.movement), "mcp");
    case "find_receipt_contact":
    case "preview_contact_receipt":
    case "confirm_contact_receipt": return handleContactReceiptTool(db, userId, toolName, args);
    case "preview_contact_budget_offset":
    case "list_contact_budget_offsets":
    case "confirm_contact_budget_offset":
    case "cancel_contact_budget_offset": return handleContactBudgetOffsetTool(db, userId, toolName, args);
    case "get_spendable_budget": return getSpendableBudget(db, userId, args);
    case "get_overview": {
      return getOverview(db, userId);
    }

    case "set_fx_rate": {
      const updated = await db.user.update({
        where: { id: userId },
        data: { fxRateUsdArs: args.rate },
        select: { id: true, fxRateUsdArs: true },
      });
      return { success: true, fxRateUsdArs: updated.fxRateUsdArs?.toString() };
    }

    // ── Accounts ─────────────────────────────────────────────────────────────

    case "list_accounts": {
      const overview = await getOverview(db, userId);
      let accounts = overview.accounts;
      if (args.currency) {
        accounts = accounts.filter((a) => a.currency === args.currency);
      }
      return { accounts };
    }

    case "create_account": {
      return db.$transaction(async (tx) => {
        const account = await tx.account.create({
          data: {
            userId,
            name: args.name,
            type: args.type,
            currency: args.currency,
            groupKey: args.groupKey ?? null,
          },
        });
        if (args.initialBalance && money(args.initialBalance).gt(0)) {
          await tx.movement.create({
            data: adjustmentMovementData(account, args.initialBalance, new Date()),
          });
        }
        return account;
      });
    }

    case "create_credit_card": {
      return createCreditCard(db, userId, {
        name: args.name,
        currency: args.currency,
        paymentBucketName: args.paymentBucketName,
        groupKey: args.groupKey,
      });
    }

    case "update_account": {
      const res = await db.account.updateMany({
        where: { id: args.id, userId },
        data: { name: args.name },
      });
      if (res.count === 0) throw new Error("Cuenta no encontrada.");
      return db.account.findUniqueOrThrow({ where: { id: args.id } });
    }

    case "archive_account": return { success: true, ...await archiveAccount(db, userId, args) };

    case "set_account_balance": {
      const acc = await db.account.findFirst({
        where: { id: args.id, userId, archivedAt: null },
      });
      if (!acc) throw new Error("Cuenta no encontrada.");
      if (acc.type === "credit_card") {
        throw new Error("El ajuste de saldo es solo para cuentas reales (no tarjetas).");
      }
      const current = await accountBalanceFor(db, acc.id);
      const delta = money(args.targetBalance).minus(current);
      if (delta.isZero()) {
        throw new Error("El saldo ya coincide con la realidad.");
      }
      const movement = await createMovement(db, userId, {
        type: "adjustment",
        accountId: acc.id,
        delta: delta.toString(),
      });
      return { success: true, movement, delta: delta.toString() };
    }

    case "get_account_detail": {
      const account = await db.account.findFirst({
        where: { id: args.id, userId, archivedAt: null },
      });
      if (!account) throw new Error("Cuenta no encontrada.");
      const [balance, movements] = await Promise.all([
        accountBalanceFor(db, account.id),
        db.movement.findMany({
          where: {
            OR: [{ accountFromId: account.id }, { accountToId: account.id }],
          },
          orderBy: { occurredAt: "desc" },
          select: {
            id: true,
            type: true,
            occurredAt: true,
            description: true,
            accountFromId: true,
            accountToId: true,
            amountFrom: true,
            amountTo: true,
            currencyFrom: true,
            currencyTo: true,
            accountFrom: { select: { name: true } },
            accountTo: { select: { name: true } },
            bucket: { select: { name: true } },
          },
        }),
      ]);
      return {
        id: account.id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        balance: balance.toString(),
        movements: movements.map((m) => {
          const isTo = m.accountToId === account.id;
          const sign = isTo && m.type === "credit_payment" ? -1 : isTo ? 1 : -1;
          const rawAmount = isTo ? m.amountTo : m.amountFrom;
          const rawCurrency = isTo ? m.currencyTo : m.currencyFrom;
          return {
            id: m.id,
            type: m.type,
            occurredAt: m.occurredAt.toISOString(),
            description: m.description,
            amount: rawAmount ? money(rawAmount.toString()).times(sign).toString() : null,
            currency: rawCurrency,
            counterpartAccountName: isTo ? (m.accountFrom?.name ?? null) : (m.accountTo?.name ?? null),
            counterpartBucketName: m.bucket?.name ?? null,
          };
        }),
      };
    }

    // ── Buckets ──────────────────────────────────────────────────────────────

    case "list_buckets": {
      const overview = await getOverview(db, userId);
      let buckets = overview.buckets;
      if (args.currency) {
        buckets = buckets.filter((b) => b.currency === args.currency);
      }
      return { buckets };
    }

    case "create_bucket": {
      return db.bucket.create({
        data: {
          userId,
          name: args.name,
          currency: args.currency,
          monthlyTarget: args.monthlyTarget ?? null,
          goalTarget: args.goalTarget ?? null,
          goalDeadline: args.goalDeadline ? new Date(args.goalDeadline) : null,
          icon: args.icon ?? null,
          color: args.color ?? null,
        },
      });
    }

    case "update_bucket": {
      const res = await db.bucket.updateMany({
        where: { id: args.id, userId },
        data: {
          name: args.name,
          monthlyTarget: args.monthlyTarget,
          goalTarget: args.goalTarget,
          goalDeadline: args.goalDeadline ? new Date(args.goalDeadline) : undefined,
          icon: args.icon,
          color: args.color,
        },
      });
      if (res.count === 0) throw new Error("Bucket no encontrado.");
      return db.bucket.findUniqueOrThrow({ where: { id: args.id } });
    }

    case "archive_bucket": {
      const card = await db.account.findFirst({
        where: { userId, paymentBucketId: args.id },
      });
      if (card) {
        throw new Error("Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.");
      }
      const res = await db.bucket.updateMany({
        where: { id: args.id, userId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) throw new Error("Bucket no encontrado.");
      return { success: true, id: args.id };
    }

    case "get_bucket_detail": {
      const bucket = await db.bucket.findFirst({
        where: { id: args.id, userId },
      });
      if (!bucket) throw new Error("Bucket no encontrado.");

      const user = await db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { fxRateUsdArs: true },
      });
      const fxRef = user.fxRateUsdArs?.toString() ?? null;

      const [periods, movements, card] = await Promise.all([
        db.bucketPeriod.findMany({
          where: { bucketId: bucket.id },
          select: { periodStart: true, allocated: true, sourceCurrency: true, indicativeRate: true },
        }),
        db.movement.findMany({
          where: { OR: [{ bucketId: bucket.id }, { bucketFromId: bucket.id }, { bucketToId: bucket.id }] },
          orderBy: { occurredAt: "desc" },
          select: {
            ...LEG_SELECT,
            id: true,
            description: true,
            occurredAt: true,
            accountFrom: { select: { name: true } },
            accountTo: { select: { name: true } },
            bucketFrom: { select: { name: true } },
            bucketTo: { select: { name: true } },
          },
        }),
        db.account.findFirst({ where: { userId, paymentBucketId: bucket.id }, select: { id: true } }),
      ]);

      const debt = card ? (await accountBalanceFor(db, card.id)).toString() : null;
      const mappedPeriods = periods.map((p) => ({
        periodStart: p.periodStart.toISOString().slice(0, 10),
        allocated: p.allocated.toString(),
        sourceCurrency: p.sourceCurrency as Currency,
        indicativeRate: p.indicativeRate?.toString() ?? null,
      }));
      const effects = bucketSliceEffects(movements.map(toLeg), bucket.id, bucket.currency);
      const { firm, reserves } = combineSlices(bucket.currency, mappedPeriods, effects);
      const available = bucketAvailableFromSlices(bucket.currency, mappedPeriods, effects, fxRef);
      const history = bucketHistory(
        mappedPeriods,
        movements.map((m) => ({
          type: m.type,
          source: m.source,
          bucketId: m.bucketId,
          amountFrom: m.amountFrom?.toString() ?? null,
          amountTo: m.amountTo?.toString() ?? null,
          occurredAt: m.occurredAt.toISOString(),
          bucketDelta: m.bucketDelta?.toString() ?? null,
          bucketCoveredDelta: m.bucketCoveredDelta?.toString() ?? null,
          reserveDelta: m.reserveDelta?.toString() ?? null,
          reserveCurrency: m.reserveCurrency,
          fxRate: m.fxRate?.toString() ?? null,
        })),
        bucket.id,
        bucket.currency,
      );

      const funding: Array<{ sourceCurrency: string; amount: string }> = [];
      if (firm.gt(0)) {
        funding.push({ sourceCurrency: bucket.currency, amount: firm.toString() });
      }
      for (const [curr, amt] of Object.entries(reserves)) {
        if (amt.gt(0)) {
          funding.push({ sourceCurrency: curr, amount: amt.toString() });
        }
      }

      return {
        id: bucket.id,
        name: bucket.name,
        currency: bucket.currency,
        monthlyTarget: bucket.monthlyTarget?.toString() ?? null,
        goalTarget: bucket.goalTarget?.toString() ?? null,
        available: available.toString(),
        isPaymentBucket: card !== null,
        funding,
        history,
        firm: firm.toString(),
        slices: Object.entries(reserves)
          .filter(([, v]) => !v.isZero())
          .map(([curr, v]) => ({ currency: curr, amount: v.toString() })),
        debt,
        fxRateUsdArs: fxRef,
        movements: movements.map((m) => {
          let firmDelta: string | null = null;
          if (m.bucketDelta !== null) {
            const raw = money(m.bucketDelta.toString());
            firmDelta = raw.isZero() && m.reserveDelta !== null ? null : (m.type === "bucket_transfer" ? (m.bucketToId === bucket.id ? raw : raw.neg()) : raw).toString();
          }
          return {
            id: m.id,
            type: m.type,
            occurredAt: m.occurredAt.toISOString(),
            description: m.description,
            firmDelta,
            reserveDelta: m.reserveDelta?.toString() ?? null,
            reserveCurrency: m.reserveCurrency,
            counterpartAccountName: m.accountFrom?.name ?? m.accountTo?.name ?? null,
            counterpartBucketName: m.bucketToId === bucket.id ? (m.bucketFrom?.name ?? null) : (m.bucketTo?.name ?? null),
          };
        }),
      };
    }

    case "fund_bucket": {
      const bucket = await db.bucket.findFirst({
        where: { id: args.bucketId, userId, archivedAt: null },
      });
      if (!bucket) throw new Error("Bucket no encontrado.");

      const sourceCurrency = args.sourceCurrency ?? bucket.currency;
      const isReservation = sourceCurrency !== bucket.currency;
      if (isReservation && !args.indicativeRate) {
        throw new Error("Reservar desde otra moneda necesita indicativeRate.");
      }

      const indicativeRate = isReservation ? args.indicativeRate : null;
      const periodStart = currentPeriodStart();
      const existing = await db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
      });
      const next = money(existing?.allocated.toString() ?? "0").plus(money(args.amount)).toString();

      await db.bucketPeriod.upsert({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
        create: { bucketId: bucket.id, periodStart, allocated: args.amount, sourceCurrency, indicativeRate },
        update: { allocated: next, indicativeRate },
      });

      return { success: true, bucketId: bucket.id, allocatedTotal: next };
    }

    case "reassign_bucket_funds": {
      if (args.fromBucketId === args.toBucketId) {
        throw new Error("Origen y destino no pueden ser el mismo bucket.");
      }
      const [from, to] = await Promise.all([
        db.bucket.findFirst({ where: { id: args.fromBucketId, userId, archivedAt: null } }),
        db.bucket.findFirst({ where: { id: args.toBucketId, userId, archivedAt: null } }),
      ]);
      if (!from || !to) throw new Error("Bucket no encontrado.");
      if (from.currency !== to.currency) throw new Error("Reasignar debe ser entre buckets de la misma moneda.");

      const periodStart = currentPeriodStart();
      const amt = money(args.amount);

      await db.$transaction(async (tx) => {
        for (const [bucketId, signed, sourceCurrency] of [
          [from.id, amt.neg(), from.currency],
          [to.id, amt, to.currency],
        ] as const) {
          const existing = await tx.bucketPeriod.findUnique({
            where: { bucketId_periodStart_sourceCurrency: { bucketId, periodStart, sourceCurrency } },
          });
          const next = money(existing?.allocated.toString() ?? "0").plus(signed).toString();
          await tx.bucketPeriod.upsert({
            where: { bucketId_periodStart_sourceCurrency: { bucketId, periodStart, sourceCurrency } },
            create: { bucketId, periodStart, allocated: signed.toString(), sourceCurrency },
            update: { allocated: next },
          });
        }
      });
      return { success: true, reallocated: args.amount };
    }

    case "withdraw_bucket_funds": {
      const bucket = await db.bucket.findFirst({
        where: { id: args.bucketId, userId, archivedAt: null },
      });
      if (!bucket) throw new Error("Bucket no encontrado.");
      const paymentCard = await db.account.findFirst({
        where: { userId, paymentBucketId: bucket.id },
      });
      if (paymentCard) {
        throw new Error("Ese bucket es la reserva de pago de una tarjeta; se maneja con gastos/pagos de tarjeta.");
      }

      const slices = await bucketSlicesFor(db, bucket.id);
      const sourceCurrency = (args.sourceCurrency ?? bucket.currency) as Currency;
      const isFirm = sourceCurrency === bucket.currency;
      const availableInCurrency = isFirm
        ? slices.firm
        : (slices.reserves[sourceCurrency] ?? new Decimal(0));

      if (money(args.amount).gt(availableInCurrency)) {
        const reserveEntries = Object.entries(slices.reserves).filter(([, v]) => v.gt(0));
        let hint = "";
        if (isFirm && reserveEntries.length > 0) {
          const reservesList = reserveEntries.map(([c, v]) => `${v.toString()} ${c}`).join(", ");
          hint = ` Este sobre tiene ${slices.firm.toString()} ${bucket.currency} firmes pero contiene reservas: ${reservesList}. Para retirar de esas reservas, pasá sourceCurrency con la moneda correspondiente y el monto en esa divisa.`;
        }
        throw new Error(`No podés sacar más del saldo disponible (${availableInCurrency.toString()} ${sourceCurrency}).${hint}`);
      }

      const periodStart = currentPeriodStart();
      const row = await db.bucketPeriod.findUnique({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
      });
      const currentAllocated = money(row?.allocated.toString() ?? "0");
      const nextAllocated = currentAllocated.minus(money(args.amount)).toString();

      await db.bucketPeriod.upsert({
        where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency } },
        create: {
          bucketId: bucket.id,
          periodStart,
          allocated: money(args.amount).neg().toString(),
          sourceCurrency,
        },
        update: {
          allocated: nextAllocated,
        },
      });
      return {
        success: true,
        withdrawn: args.amount,
        remainingAvailable: availableInCurrency.minus(money(args.amount)).toString(),
      };
    }

    case "convert_bucket_reservation": {
      return convertReservation(db, userId, {
        bucketId: args.bucketId,
        sourceCurrency: args.sourceCurrency,
        amount: args.amount,
        rate: args.rate,
        fromAccountId: args.fromAccountId,
        toAccountId: args.toAccountId,
      });
    }

    case "convert_payment_slice": {
      return convertPaymentSlice(db, userId, {
        bucketId: args.bucketId,
        sliceCurrency: args.sliceCurrency,
        amount: args.amount,
        rate: args.rate,
        fromAccountId: args.fromAccountId,
        toAccountId: args.toAccountId,
      });
    }

    case "preview_exchange_allocation":
    case "apply_exchange_allocation": return handleExchangeAllocationToolCall(db, userId, toolName, args);

    case "preview_card_payment":
    case "register_card_payment":
    case "list_card_payment_exchanges":
    case "reverse_card_payment": return handleCardPaymentToolCall(db, userId, toolName, args);

    case "preview_payment_reserve_release": {
      return previewPaymentRelease(db, userId, args);
    }
    case "release_payment_reserve": {
      return releasePaymentReserve(db, userId, args);
    }
    case "release_payment_foreign_slice": {
      return paymentReleaseForeignSlice(db, userId, {
        bucketId: args.bucketId,
        sourceCurrency: args.sourceCurrency,
        amount: args.amount,
      });
    }

    case "payment_withdraw_excess": {
      return paymentWithdrawExcess(db, userId, {
        bucketId: args.bucketId,
        amount: args.amount,
      });
    }

    case "payment_cover": {
      return paymentCover(db, userId, {
        bucketId: args.bucketId,
        amount: args.amount,
        fromBucketId: args.fromBucketId,
      });
    }

    // ── Movements ────────────────────────────────────────────────────────────

    case "refund_purchase": {
      return createPurchaseRefund(db, userId, purchaseRefundInput.parse(args));
    }
    case "list_purchase_refunds": {
      return listPurchaseRefunds(db, userId, purchaseRefundListInput.parse(args).purchaseId);
    }
    case "create_movement": {
      return createMovement(db, userId, args as unknown as CreateMovementInput, { source: "mcp" });
    }

    case "list_movements": {
      const take = Math.min(Math.max(Number(args.limit ?? 50), 1), 100);
      const rows = await db.movement.findMany({
        where: { userId },
        orderBy: { occurredAt: "desc" },
        take,
      });
      return {
        movements: rows.map((m) => ({
          originalPurchaseId: m.originalPurchaseId,
          id: m.id,
          type: m.type,
          occurredAt: m.occurredAt.toISOString(),
          description: m.description,
          amountFrom: m.amountFrom?.toString() ?? null,
          amountTo: m.amountTo?.toString() ?? null,
          currencyFrom: m.currencyFrom,
          currencyTo: m.currencyTo,
          bucketDelta: m.bucketDelta?.toString() ?? null,
          reserveDelta: m.reserveDelta?.toString() ?? null,
          sharedWith: m.sharedWith,
          aRecuperar: m.aRecuperar?.toString() ?? null,
        })),
      };
    }

    case "get_payment_correction_options":
      return paymentCorrectionOptions(db, userId, args);
    case "preview_payment_correction":
      return previewPaymentCorrection(db, userId, args);
    case "correct_payment_method":
      return correctPaymentMethod(db, userId, args);

    case "delete_movement": {
      await deleteMovement(db, userId, args.movementId);
      return { success: true, deletedMovementId: args.movementId };
    }

    case "list_recoveries": {
      const status = args.status === "cancelled" ? "cancelled" : args.status === "settled" ? "settled" : "open";
      const recoveries = await listRecoveries(db, userId, status);
      return recoveries.map((r) => ({
        id: r.id,
        movementId: r.movementId,
        amount: r.amount.toString(),
        currency: r.currency,
        status: r.status,
        sharedWith: r.movement.sharedWith,
        description: r.movement.description,
        occurredAt: r.movement.occurredAt.toISOString(),
        settlementMovementId: r.settlementMovementId,
      }));
    }

    case "settle_recovery": {
      return settleRecovery(db, userId, {
        clientMutationId: args.clientMutationId,
        recoveryId: args.recoveryId,
        amount: args.amount,
        accountToId: args.accountToId,
        description: args.description,
      });
    }

    // ── Recurrent Rules & Reminders ──────────────────────────────────────────

    case "list_recurrent_rules": {
      const activeOnly = args.activeOnly ?? true;
      const rules = await db.recurrentRule.findMany({
        where: { userId, ...(activeOnly ? { active: true } : {}) },
        orderBy: { nextRunAt: "asc" },
      });
      return { rules };
    }

    case "create_recurrent_rule": {
      const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const schedule = args.frequency === "monthly"
        ? { frequency: "monthly" as const, dayOfMonth: Number(args.dayOfMonth ?? 1) }
        : { frequency: "weekly" as const, dayOfWeek: Number(args.dayOfWeek ?? 1) };
      const nextRunAt = computeNextRun(schedule, new Date(), user.timezone);

      return db.recurrentRule.create({
        data: {
          userId,
          name: args.name,
          amountExpected: args.amountExpected,
          currency: args.currency,
          accountId: args.accountId,
          bucketId: args.bucketId,
          frequency: args.frequency,
          dayOfMonth: args.frequency === "monthly" ? Number(args.dayOfMonth ?? 1) : null,
          dayOfWeek: args.frequency === "weekly" ? Number(args.dayOfWeek ?? 1) : null,
          nextRunAt,
        },
      });
    }

    case "update_recurrent_rule": {
      const current = await db.recurrentRule.findFirst({ where: { id: args.id, userId } });
      if (!current) throw new Error("Regla no encontrada.");
      const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const schedule = args.frequency === "monthly"
        ? { frequency: "monthly" as const, dayOfMonth: Number(args.dayOfMonth ?? 1) }
        : { frequency: "weekly" as const, dayOfWeek: Number(args.dayOfWeek ?? 1) };
      const nextRunAt = computeNextRun(schedule, new Date(), user.timezone);

      return db.recurrentRule.update({
        where: { id: args.id },
        data: {
          name: args.name,
          amountExpected: args.amountExpected,
          currency: args.currency,
          accountId: args.accountId,
          bucketId: args.bucketId,
          frequency: args.frequency,
          dayOfMonth: args.frequency === "monthly" ? Number(args.dayOfMonth ?? 1) : null,
          dayOfWeek: args.frequency === "weekly" ? Number(args.dayOfWeek ?? 1) : null,
          active: args.active !== undefined ? args.active : current.active,
          nextRunAt,
        },
      });
    }

    case "archive_recurrent_rule": {
      const changed = await db.recurrentRule.updateMany({
        where: { id: args.id, userId },
        data: { active: false },
      });
      if (!changed.count) throw new Error("Regla no encontrada.");
      return { success: true, id: args.id };
    }

    case "list_reminders": {
      const status = args.status ?? "pending";
      const reminders = await db.reminder.findMany({
        where: { userId, status },
        orderBy: { scheduledFor: "asc" },
      });
      return { reminders };
    }

    case "confirm_reminder": {
      const movement = await confirmReminder(db, userId, args.reminderId, args.amount);
      return { success: true, movement };
    }

    case "skip_reminder": {
      const result = await skipReminder(db, userId, args.reminderId);
      return { success: true, ...result };
    }

    default:
      throw new Error(`Herramienta '${toolName}' desconocida.`);
  }
}
