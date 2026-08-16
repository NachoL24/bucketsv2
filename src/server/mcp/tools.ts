/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PrismaClient } from "@prisma/client";

import { money } from "@/lib/money";
import { computeNextRun } from "@/lib/dates";
import { getOverview } from "@/server/services/overview";
import { createCreditCard } from "@/server/services/credit-cards";
import { adjustmentMovementData, CreateMovementInput, createMovement } from "@/server/services/movements";
import { currentPeriodStart } from "@/server/services/buckets";
import { confirmReminder, skipReminder } from "@/server/services/recurrent-rules";

// ─── Tool Definitions & Schemas ──────────────────────────────────────────────

export const toolDefinitions = [
  {
    name: "get_overview",
    description: "Get full financial overview: account balances, credit card debts, bucket budgets and available balances, 'Para asignar' unallocated funds in ARS and USD, and the reference USD/ARS exchange rate.",
    inputSchema: {
      type: "object",
      properties: {},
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
    name: "create_movement",
    description: "Record a financial movement: income, expense, transfer, currency exchange, bucket transfer, credit card expense, or credit card payment.",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["income", "expense", "transfer", "exchange", "bucket_transfer", "credit_expense", "credit_payment"],
          description: "Type of movement",
        },
        accountFromId: { type: "string", description: "Source account ID (for expense, transfer, exchange, credit_payment)" },
        accountToId: { type: "string", description: "Destination account or credit card ID (for income, transfer, exchange, credit_expense, credit_payment)" },
        bucketId: { type: "string", description: "Category bucket ID (for expense or credit_expense)" },
        bucketFromId: { type: "string", description: "Source bucket ID (for bucket_transfer)" },
        bucketToId: { type: "string", description: "Destination bucket ID (for bucket_transfer)" },
        amount: { type: "string", description: "Amount (for transfer, bucket_transfer, credit_payment)" },
        amountFrom: { type: "string", description: "Amount from (for expense, exchange)" },
        amountTo: { type: "string", description: "Amount to (for income, exchange, credit_expense)" },
        bucketAmount: { type: "string", description: "Optional split amount applied to the bucket if different from transaction total" },
        rate: { type: "string", description: "Exchange rate if transaction crosses currencies" },
        occurredAt: { type: "string", description: "ISO date-time when transaction occurred (defaults to now)" },
        description: { type: "string", description: "Transaction description/note" },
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
];

// ─── Tool Dispatcher ─────────────────────────────────────────────────────────

export async function handleToolCall(
  db: PrismaClient,
  userId: string,
  toolName: string,
  args: Record<string, any> = {},
): Promise<any> {
  switch (toolName) {
    case "get_overview": {
      return getOverview(db, userId);
    }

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

    case "create_movement": {
      return createMovement(db, userId, args as unknown as CreateMovementInput);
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
        })),
      };
    }

    case "delete_movement": {
      const res = await db.movement.deleteMany({
        where: { id: args.movementId, userId },
      });
      if (res.count === 0) throw new Error("Movimiento no encontrado.");
      return { success: true, deletedMovementId: args.movementId };
    }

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

    case "set_fx_rate": {
      const updated = await db.user.update({
        where: { id: userId },
        data: { fxRateUsdArs: args.rate },
        select: { id: true, fxRateUsdArs: true },
      });
      return { success: true, fxRateUsdArs: updated.fxRateUsdArs?.toString() };
    }

    default:
      throw new Error(`Herramienta '${toolName}' desconocida.`);
  }
}
