import { assertNotNoncashReconciled } from "@/server/services/noncash-reconciliation";
import { isPrismaTransactionConflict } from "../services/prisma-transaction-errors";
import { z } from "zod";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import Decimal from "decimal.js";
import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient, Currency } from "@prisma/client";
import {
  amountInput,
  currencyInput,
  reasonInput,
} from "@/features/shared/validation";
import { createMovement } from "@/server/services/movements";
import { settleRecovery } from "@/server/services/recoveries";
import { bucketSlicesFor } from "@/server/services/bucket-queries";
import { contactGross } from "@/server/services/contact-wealth";
import { PAYMENT_RECOVERY_FUNDING } from "@/server/services/payment-method-correction";
export { contactGross } from "@/server/services/contact-wealth";
type Db = PrismaClient | Prisma.TransactionClient;
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
function canonicalRequest(value: unknown) {
  function normalize(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item)
      .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => [key, normalize(v)]));
    return item;
  }
  return JSON.stringify(normalize(value));
}
const uuid = z.string().uuid();
const paymentDateInput = z.union([z.string().date(), z.string().datetime({ offset: true })]);
const scopeRows = z.array(z.object({ id: uuid, amount: amountInput }).strict()).max(200)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, "La selección contiene duplicados.")
  .transform((rows) => rows.map((r) => ({ ...r, amount: new Decimal(r.amount).toString() })).sort((a, b) => a.id.localeCompare(b.id)));
export const contactSettlementInput = z
  .object({
    contactId: uuid,
    accountId: uuid.optional(),
    currency: currencyInput,
    amount: amountInput.optional(),
    direction: z.enum(["receive", "pay", "offset"]),
    clientMutationId: uuid,
    reason: reasonInput,
    netMutual: z.boolean(),
    occurredAt: paymentDateInput.optional(),
    scope: z.object({ recoveries: scopeRows.refine((rows) => rows.length > 0, "Elegí recuperos."), debts: scopeRows }).strict().optional(),
  })
  .refine(
    (v) => v.direction === "offset" || Boolean(v.accountId && v.amount),
    "Elegí cuenta e importe de la transferencia.",
  ).refine(
    (v) => !v.scope || v.direction !== "pay",
    "La selección de gastos admite cobros o compensaciones.",
  ).refine(
    (v) => v.direction === "pay" || (v.netMutual && v.occurredAt === undefined),
    "La fecha y la opción de pagar sin compensar son solo para pagos salientes.",
  );
export const contactReversalInput = z.object({
  id: uuid,
  clientMutationId: uuid,
  reason: reasonInput,
});
export const migrationInput = z.object({ movementId: uuid, contactId: uuid });
async function ownedContact(db: Db, userId: string, id: string) {
  const contact = await db.contact.findFirst({
    where: { id, userId, archivedAt: null },
    include: {
      ledgerEntries: {
        orderBy: { sequence: "asc" },
        include: {
          sourceMovement: { select: { source: true, type: true, occurredAt: true } },
          settlement: { select: { direction: true, detail: true } },
        },
      },
    },
  });
  if (!contact)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Contacto no encontrado.",
    });
  return contact;
}

// Only explicit contact-paid expenses can be selected as debts. Old unscoped
// settlements may have consumed them without per-entry lineage: fail closed.
async function selectableDebts(db: Db, userId: string, contact: Awaited<ReturnType<typeof ownedContact>>) {
  const active = await db.contactSettlement.findMany({ where: { userId, contactId: contact.id, reversedAt: null, direction: { not: "reverse" } } });
  const blocked = new Set<string>();
  const consumed = new Map<string, Decimal>();
  const allocationSchema = z.array(z.object({ id: uuid, amount: amountInput }));
  for (const settlement of active) {
    const detail = settlement.detail as { offset?: string; debts?: unknown };
    if (settlement.direction !== "pay" && !new Decimal(detail.offset ?? "0").gt(0)) continue;
    const allocations = allocationSchema.safeParse(detail.debts);
    if (!allocations.success || settlement.direction === "pay") { blocked.add(settlement.currency); continue; }
    for (const allocation of allocations.data) consumed.set(allocation.id, (consumed.get(allocation.id) ?? new Decimal(0)).plus(allocation.amount));
  }
  const debts = contact.ledgerEntries.filter((e) => e.kind === "expense_debt" && e.amount.lt(0) &&
    e.sourceMovement?.type === "contact_expense" && !e.settlementId && !e.reversesEntryId && !blocked.has(e.currency))
    .map((e) => ({ id: e.id, movementId: e.sourceMovementId!, currency: e.currency,
      description: e.description, amount: e.amount.negated().minus(consumed.get(e.id) ?? 0).toString() }))
    .filter((e) => new Decimal(e.amount).gt(0));
  return { debts, blockedCurrencies: [...blocked] };
}
export async function contactWorkspace(
  db: PrismaClient,
  userId: string,
  contactId?: string,
) {
  const rows = await db.contact.findMany({
    where: { userId, archivedAt: null },
    include: {
      ledgerEntries: {
        include: { sourceMovement: { select: { source: true, type: true } } },
      },
    },
    orderBy: { name: "asc" },
  });
  const contacts = rows.map((row) => ({
    id: row.id,
    name: row.name,
    balances: (["ARS", "USD"] as const).map((currency) => {
      const totals = contactGross(
        row.ledgerEntries.filter((e) => e.currency === currency),
      );
      return {
        currency,
        credit: totals.credit.toString(),
        debt: totals.debt.toString(),
        net: totals.net.toString(),
      };
    }),
  }));
  const selected = contactId ? await ownedContact(db, userId, contactId) : null;
  const running: Record<string, Decimal> = {};
  const entries =
    selected?.ledgerEntries.map((e) => {
      running[e.currency] = (running[e.currency] ?? new Decimal(0)).plus(
        e.amount.toString(),
      );
      return {
        id: e.id,
        amount: e.amount.toString(),
        currency: e.currency,
        kind: e.kind,
        description: e.description,
        sourceMovementId: e.sourceMovementId,
        settlementId: e.settlementId,
        reversesEntryId: e.reversesEntryId,
        createdAt: e.createdAt.toISOString(),
        balanceAfter: running[e.currency].toString(),
      };
    }) ?? [];
  const settlements = contactId
    ? await db.contactSettlement.findMany({
        where: { userId, contactId },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const selection = selected ? {
    ...(await selectableDebts(db, userId, selected)),
    recoveries: (await Promise.all((["ARS", "USD"] as const).map((currency) => openRecoveries(db, userId, selected.id, currency)))).flat()
      .map((r) => ({ id: r.id, movementId: r.movementId, currency: r.currency, amount: r.amount.toString(), description: r.movement.description })),
  } : null;
  const legacy = await db.movement.findMany({
    where: {
      userId,
      aRecuperar: { gt: 0 },
      contactLedgerEntries: { none: {} },
    },
    include: { recoveries: true },
    orderBy: { occurredAt: "asc" },
  });
  return {
    contacts,
    detail: selected
      ? {
          id: selected.id,
          name: selected.name,
          entries,
          selection,
          settlements: settlements.map((s) => ({
            id: s.id,
            currency: s.currency,
            amount: s.amount.toString(),
            direction: s.direction,
            reason: (s.request as { reason?: string }).reason ?? "",
            reversedAt: s.reversedAt?.toISOString() ?? null,
            createdAt: s.createdAt.toISOString(),
            scoped: Boolean((s.request as { scope?: unknown }).scope),
            offset: (s.detail as { offset?: string }).offset ?? null,
          })),
        }
      : null,
    legacy: legacy.map((m) => ({
      id: m.id,
      description: m.description,
      sharedWith: m.sharedWith,
      currency: m.currencyFrom ?? m.currencyTo,
      initial: m.aRecuperar!.toString(),
      remaining: m.recoveries
        .filter((r) => r.status === "open")
        .reduce((sum, r) => sum.plus(r.amount.toString()), new Decimal(0))
        .toString(),
    })),
  };
}
export async function migrateContactRecovery(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof migrationInput>,
) {
  const input = migrationInput.parse(raw);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    await ownedContact(tx, userId, input.contactId);
    const previous = await tx.contactMigration.findUnique({
      where: { movementId: input.movementId },
    });
    if (previous) {
      if (previous.userId !== userId || previous.contactId !== input.contactId)
        return bad("Ese movimiento ya fue migrado a otro contacto.");
      return { id: previous.id, migrated: false };
    }
    const m = await tx.movement.findFirst({
      where: { id: input.movementId, userId },
      include: { recoveries: true, contactLedgerEntries: true },
    });
    if (!m || !m.aRecuperar?.gt(0) || !m.sharedWith)
      return bad("No es un recupero histórico válido.");
    if (m.contactLedgerEntries.length) return { id: m.id, migrated: false };
    const currency = m.currencyFrom ?? m.currencyTo;
    if (!currency) return bad("El movimiento no tiene moneda.");
    const valid = m.recoveries.filter((r) => r.settlementKind !== "reversed");
    const total = valid.reduce(
      (sum, r) => sum.plus(r.amount.toString()),
      new Decimal(0),
    );
    if (!total.equals(m.aRecuperar))
      return bad(
        "El historial de recuperos no coincide con el importe original. Requiere revisión manual.",
      );
    await tx.contactLedgerEntry.create({
      data: {
        userId,
        contactId: input.contactId,
        currency,
        amount: m.aRecuperar,
        kind: "expense_credit",
        sourceMovementId: m.id,
        description: "Migración: crédito del gasto original",
      },
    });
    for (const r of valid.filter((r) => r.status === "settled" || r.status === "cancelled"))
      await tx.contactLedgerEntry.create({
        data: {
          userId,
          contactId: input.contactId,
          currency,
          amount: r.amount.negated(),
          kind: r.status === "cancelled" ? "credit_adjustment" : "receipt",
          sourceMovementId: r.settlementMovementId,
          description: `Migración: ${r.status === "cancelled" ? "cancelación sin cobro" : "cobro histórico"} ${r.id}`,
        },
      });
    const record = await tx.contactMigration.create({
      data: {
        userId,
        movementId: m.id,
        contactId: input.contactId,
        detail: {
          originalCredit: m.aRecuperar.toString(),
          recoveries: valid.map((r) => ({
            id: r.id,
            amount: r.amount.toString(),
            status: r.status,
            settlementMovementId: r.settlementMovementId,
          })),
        },
      },
    });
    return { id: record.id, migrated: true };
  });
}
type RecoveryChange = { settledId: string; movementId: string; amount: string };
type Funding = { bucketId: string; amount: string };
async function openRecoveries(
  tx: Db,
  userId: string,
  contactId: string,
  currency: Currency,
) {
  const rows = await tx.recovery.findMany({
    where: {
      userId,
      currency,
      status: "open",
      movement: { contactLedgerEntries: { some: { contactId, userId } } },
    },
    include: {
      movement: {
        include: { contactLedgerEntries: { where: { contactId, userId } } },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.filter((r) =>
    r.movement.contactLedgerEntries
      .reduce((sum, e) => sum.plus(e.amount.toString()), new Decimal(0))
      .gt(0),
  );
}
// Inbound receipts and outgoing payments are separate MCP commands.
export const contactReceiptInput = z.object({
  contactId: uuid,
  accountId: uuid,
  currency: currencyInput,
  amount: amountInput.transform((value) => new Decimal(value).toFixed()),
  reason: reasonInput,
  clientMutationId: uuid,
}).strict();

type ContactReceipt = z.output<typeof contactReceiptInput>;

export const contactPaymentInput = contactReceiptInput.extend({
  occurredAt: paymentDateInput,
  netMutual: z.boolean(),
}).strict();
type ContactPayment = z.output<typeof contactPaymentInput>;
type SettlementGuard =
  | { kind: "receipt"; input: ContactReceipt; previewToken: string }
  | { kind: "payment"; input: ContactPayment; previewToken: string };

async function paymentTiming(db: Db, userId: string, date: string) {
  const now = new Date();
  if (date.length !== 10) {
    const instant = new Date(date);
    if (instant > now) return bad("La fecha del pago no puede ser futura.");
    return { occurredAt: instant.toISOString(), isLater: (event: Date) => event > instant };
  }
  const { timezone } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
  if (date > formatInTimeZone(now, timezone, "yyyy-MM-dd"))
    return bad("La fecha del pago no puede ser futura.");
  // Canonical storage for a date without a known time, as for confirmed reminders.
  return {
    occurredAt: fromZonedTime(`${date}T12:00:00`, timezone).toISOString(),
    isLater: (event: Date) => formatInTimeZone(event, timezone, "yyyy-MM-dd") > date,
  };
}

async function inspectContactPayment(db: Db, userId: string, input: ContactPayment) {
  const contact = await ownedContact(db, userId, input.contactId);
  const account = await db.account.findFirst({
    where: { id: input.accountId, userId, archivedAt: null, currency: input.currency, type: { not: "credit_card" } },
    select: { id: true, name: true },
  });
  if (!account) return bad("Elegí una cuenta real propia en la misma moneda.");
  const { occurredAt, isLater } = await paymentTiming(db, userId, input.occurredAt);
  const ledger = contact.ledgerEntries.filter((entry) => entry.currency === input.currency);
  const datedSettlementDetail = z.object({ occurredAt: z.string().datetime({ offset: true }) });
  const economicDate = (entry: (typeof ledger)[number]) => {
    if (entry.sourceMovement?.occurredAt) return entry.sourceMovement.occurredAt;
    // Offset entries have no cash movement of their own. Keep reversals and
    // undated settlements on their actual append date.
    if ((entry.kind === "offset_credit" || entry.kind === "offset_debt") &&
        !entry.reversesEntryId && entry.settlement?.direction === "pay") {
      const detail = datedSettlementDetail.safeParse(entry.settlement.detail);
      if (detail.success) return new Date(detail.data.occurredAt);
    }
    return entry.createdAt;
  };
  // Generic contact settlements consume a currency-wide balance, not dated
  // allocations. Reject ambiguity rather than applying an old transfer to
  // newer activity. A cash-only payment cannot consume newer receivables.
  const conflicting = ledger.some((entry) => {
    if (!isLater(economicDate(entry))) return false;
    const delta = contactGross([entry]);
    return !delta.debt.isZero() || (input.netMutual && !delta.credit.isZero());
  });
  if (conflicting)
    throw new TRPCError({ code: "CONFLICT", message: "Hay movimientos posteriores a la fecha del pago que podrían mezclarse en la liquidación. No se registró el pago." });
  const totals = contactGross(ledger);
  const amount = new Decimal(input.amount);
  const offset = input.netMutual ? Decimal.min(totals.credit, totals.debt) : new Decimal(0);
  if (totals.credit.lt(0) || totals.debt.lt(0) || amount.gt(totals.debt.minus(offset)))
    return bad("El pago debe estar dentro de la deuda pendiente que se liquida.");
  const open = input.netMutual ? await openRecoveries(db, userId, contact.id, input.currency) : [];
  const fingerprint = canonicalRequest({
    operation: "contact-payment-v1", userId, input, account, occurredAt, contact: { id: contact.id, name: contact.name },
    ledger: ledger.map((entry) => [entry.id, entry.amount.toString(), entry.kind, entry.sourceMovementId,
      entry.sourceMovement?.source, entry.sourceMovement?.type, economicDate(entry).toISOString()]),
    open: open.map(({ id, amount, movementId }) => [id, amount.toString(), movementId]),
  });
  return {
    payment: input,
    contactName: contact.name,
    accountName: account.name,
    occurredAt,
    payableBefore: totals.debt.toFixed(),
    receivableBefore: totals.credit.toFixed(),
    reciprocalOffset: offset.toFixed(),
    payableAfter: totals.debt.minus(offset).minus(amount).toFixed(),
    receivableAfter: totals.credit.minus(offset).toFixed(),
    previewToken: createHash("sha256").update(fingerprint).digest("hex"),
  };
}

export function previewContactPayment(db: PrismaClient, userId: string, input: ContactPayment) {
  return db.$transaction((tx) => inspectContactPayment(tx, userId, input), { isolationLevel: "RepeatableRead" });
}

async function inspectContactReceipt(db: Db, userId: string, input: ContactReceipt) {
  const contact = await ownedContact(db, userId, input.contactId);
  const account = await db.account.findFirst({
    where: { id: input.accountId, userId, archivedAt: null, currency: input.currency, type: { not: "credit_card" } },
    select: { id: true, name: true },
  });
  if (!account) return bad("Elegí una cuenta real propia en la misma moneda.");
  const ledger = contact.ledgerEntries.filter((entry) => entry.currency === input.currency);
  const totals = contactGross(ledger);
  const amount = new Decimal(input.amount);
  if (totals.credit.lt(0) || totals.debt.lt(0) || amount.gt(totals.net))
    return bad("El cobro debe estar dentro del saldo neto pendiente.");
  const offset = Decimal.min(totals.credit, totals.debt);
  const open = await openRecoveries(db, userId, contact.id, input.currency);
  let offsetLeft = offset;
  let receiptLeft = amount;
  let cardReceipt = new Decimal(0);
  for (const recovery of open) {
    const available = new Decimal(recovery.amount.toString());
    const offsetPortion = Decimal.min(available, offsetLeft);
    offsetLeft = offsetLeft.minus(offsetPortion);
    const cashPortion = Decimal.min(receiptLeft, available.minus(offsetPortion));
    receiptLeft = receiptLeft.minus(cashPortion);
    if (recovery.movement.type === "credit_expense") cardReceipt = cardReceipt.plus(cashPortion);
  }
  const fingerprint = canonicalRequest({
    operation: "contact-receipt-v1", userId, input, account, contact: { id: contact.id, name: contact.name },
    ledger: ledger.map(({ id, amount, kind, sourceMovementId, sourceMovement }) => [id, amount.toString(), kind, sourceMovementId,
      sourceMovement && { source: sourceMovement.source, type: sourceMovement.type }]),
    open: open.map(({ id, amount, movementId, movement }) => [id, amount.toString(), movementId, movement.type, movement.accountToId]),
  });
  return {
    receipt: input,
    contactName: contact.name,
    accountName: account.name,
    netBefore: totals.net.toFixed(),
    reciprocalOffset: offset.toFixed(),
    netAfter: totals.net.minus(amount).toFixed(),
    linkedCardRecoveryAmount: cardReceipt.toFixed(),
    maxAutomaticCardReserve: cardReceipt.toFixed(),
    cashWithoutLinkedRecovery: receiptLeft.toFixed(),
    previewToken: createHash("sha256").update(fingerprint).digest("hex"),
  };
}

export async function previewContactReceipt(db: PrismaClient, userId: string, input: ContactReceipt) {
  return db.$transaction((tx) => inspectContactReceipt(tx, userId, input), { isolationLevel: "RepeatableRead" });
}

function retryableSettlementConflict(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  if (isPrismaTransactionConflict(error)) return true;
  if (error.code !== "P2002" || !("meta" in error)) return false;
  const meta = error.meta as { modelName?: string; target?: unknown } | undefined;
  if (meta?.modelName && meta.modelName !== "ContactSettlement") return false;
  const target = meta?.target;
  const fields = Array.isArray(target) ? [...target].map(String).sort().join(",") : target;
  return fields === "clientMutationId,userId" || fields === "client_mutation_id,user_id"
    || fields === "contact_settlements_user_id_client_mutation_id_key";
}

async function settleMcpWithRetry(db: PrismaClient, userId: string, guard: SettlementGuard) {
  const request = guard.kind === "receipt"
    ? { ...guard.input, direction: "receive" as const, netMutual: true }
    : { ...guard.input, direction: "pay" as const };
  // A concurrent writer can commit while this transaction waits on the user lock.
  // Start a new snapshot so idempotency and the preview token are checked again.
  for (let attempt = 1; ; attempt++) {
    try {
      return await settleContact(db, userId, request, guard);
    } catch (error) {
      if (attempt >= 3 || !retryableSettlementConflict(error)) throw error;
    }
  }
}

export async function confirmContactReceipt(db: PrismaClient, userId: string, input: ContactReceipt, previewToken: string) {
  const result = await settleMcpWithRetry(db, userId, { kind: "receipt", input, previewToken });
  const settlement = await db.contactSettlement.findFirstOrThrow({
    where: { id: result.id, userId, contactId: input.contactId },
    select: { id: true, amount: true, currency: true, accountId: true, detail: true, reversedAt: true },
  });
  const detail = settlement.detail as { funding?: Funding[]; movementIds?: string[]; offset?: string };
  return {
    id: settlement.id, accountId: settlement.accountId, amount: settlement.amount.toFixed(), currency: settlement.currency,
    movementIds: detail.movementIds ?? [], cardReserves: detail.funding ?? [],
    reciprocalOffset: detail.offset ?? "0", reversed: settlement.reversedAt !== null,
  };
}

export async function confirmContactPayment(db: PrismaClient, userId: string, input: ContactPayment, previewToken: string) {
  const result = await settleMcpWithRetry(db, userId, { kind: "payment", input, previewToken });
  const settlement = await db.contactSettlement.findFirstOrThrow({
    where: { id: result.id, userId, contactId: input.contactId },
    select: { id: true, amount: true, currency: true, accountId: true, detail: true, reversedAt: true },
  });
  const detail = settlement.detail as { movementIds?: string[]; offset?: string; occurredAt?: string };
  return {
    id: settlement.id, accountId: settlement.accountId, amount: settlement.amount.toFixed(), currency: settlement.currency,
    occurredAt: detail.occurredAt, movementIds: detail.movementIds ?? [],
    reciprocalOffset: detail.offset ?? "0", reversed: settlement.reversedAt !== null,
  };
}

export async function settleContact(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof contactSettlementInput>,
  guard?: SettlementGuard,
) {
  const input = contactSettlementInput.parse(raw);
  const request = JSON.parse(JSON.stringify(input));
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const previous = await tx.contactSettlement.findUnique({
      where: {
        userId_clientMutationId: {
          userId,
          clientMutationId: input.clientMutationId,
        },
      },
    });
    if (previous) {
      if (canonicalRequest(previous.request) !== canonicalRequest(request))
        throw new TRPCError({
          code: "CONFLICT",
          message: "La clave ya corresponde a otra liquidación.",
        });
      return { id: previous.id };
    }
    let occurredAt: string | undefined;
    if (guard) {
      const reviewed = guard.kind === "receipt"
        ? await inspectContactReceipt(tx, userId, guard.input)
        : await inspectContactPayment(tx, userId, guard.input);
      if (reviewed.previewToken !== guard.previewToken)
        throw new TRPCError({ code: "CONFLICT", message: "El estado de la liquidación cambió. Volvé a previsualizarla." });
      if ("occurredAt" in reviewed) occurredAt = reviewed.occurredAt;
    } else if (input.occurredAt) {
      const { contactId, accountId, currency, amount, reason, clientMutationId, netMutual } = input;
      const payment = contactPaymentInput.parse({ contactId, accountId, currency, amount, reason, clientMutationId, netMutual, occurredAt: input.occurredAt });
      occurredAt = (await inspectContactPayment(tx, userId, payment)).occurredAt;
    }
    const contact = await ownedContact(tx, userId, input.contactId);
    let totals = contactGross(
      contact.ledgerEntries.filter((e) => e.currency === input.currency),
    );
    if (input.scope) {
      const available = await openRecoveries(tx, userId, contact.id, input.currency);
      const debtState = await selectableDebts(tx, userId, contact);
      if (input.scope.debts.length && debtState.blockedCurrencies.includes(input.currency))
        return bad("Hay liquidaciones anteriores sin asignación de deuda. No se puede reutilizar su importe.");
      for (const row of input.scope.recoveries) {
        const recovery = available.find((r) => r.id === row.id);
        if (!recovery || !new Decimal(row.amount).equals(recovery.amount.toString()))
          return bad("La selección de recuperos cambió o no pertenece a este contacto y moneda. Actualizá la vista previa.");
      }
      for (const row of input.scope.debts) {
        const debt = debtState.debts.find((d) => d.id === row.id && d.currency === input.currency);
        if (!debt || !new Decimal(row.amount).equals(debt.amount))
          return bad("La deuda seleccionada cambió o no corresponde a un gasto pendiente de este contacto y moneda.");
      }
      const credit = input.scope.recoveries.reduce((sum, r) => sum.plus(r.amount), new Decimal(0));
      const debt = input.scope.debts.reduce((sum, d) => sum.plus(d.amount), new Decimal(0));
      if (credit.lt(debt)) return bad("Los recuperos seleccionados no cubren la deuda elegida.");
      totals = { credit, debt, net: credit.minus(debt) };
    }
    if (totals.credit.lt(0) || totals.debt.lt(0))
      return bad(
        "Hay un saldo histórico inconsistente. Revisalo antes de liquidar.",
      );
    const requested = new Decimal(input.amount ?? "0");
    const offset = input.netMutual ? Decimal.min(totals.credit, totals.debt) : new Decimal(0);
    const maxPayment = input.direction === "pay" ? totals.debt.minus(offset) : totals.net.abs();
    if (
      input.direction === "offset"
        ? !requested.isZero()
        : requested.lte(0) || requested.gt(maxPayment)
    )
      return bad("Importe fuera del saldo neto pendiente.");
    if (
      (input.direction === "receive" && !totals.net.gt(0)) ||
      (input.direction === "pay" && !maxPayment.gt(0))
    )
      return bad(
        "El sentido de la transferencia no coincide con el saldo neto.",
      );
    if (input.direction === "offset" && offset.isZero())
      return bad("No hay deudas recíprocas para compensar.");
    const account =
      input.direction === "offset" || !input.accountId
        ? null
        : await tx.account.findFirst({
            where: {
              id: input.accountId,
              userId,
              archivedAt: null,
              currency: input.currency,
              type: { not: "credit_card" },
            },
          });
    if (input.direction !== "offset" && !account)
      return bad("Elegí una cuenta real propia en la misma moneda.");
    const settlement = await tx.contactSettlement.create({
      data: {
        userId,
        contactId: contact.id,
        accountId: account?.id,
        currency: input.currency,
        amount: requested.toString(),
        direction: input.direction,
        clientMutationId: input.clientMutationId,
        request,
        detail: {},
      },
    });
    const changes: RecoveryChange[] = [],
      funding: Funding[] = [],
      movementIds: string[] = [];
    let offsetLeft = offset;
    for (const r of await openRecoveries(
      tx,
      userId,
      contact.id,
      input.currency,
    )) {
      if (input.scope && !input.scope.recoveries.some((row) => row.id === r.id)) continue;
      if (offsetLeft.isZero()) break;
      const portion = Decimal.min(offsetLeft, r.amount.toString());
      let settledId: string;
      if (portion.equals(r.amount)) {
        await tx.recovery.update({
          where: { id: r.id },
          data: {
            status: "settled",
            settlementKind: "netting",
            settledAt: new Date(),
          },
        });
        settledId = r.id;
      } else {
        await tx.recovery.update({
          where: { id: r.id },
          data: { amount: r.amount.minus(portion) },
        });
        settledId = (
          await tx.recovery.create({
            data: {
              userId,
              movementId: r.movementId,
              currency: input.currency,
              amount: portion.toString(),
              status: "settled",
              settlementKind: "netting",
              settledAt: new Date(),
            },
          })
        ).id;
      }
      changes.push({
        settledId,
        movementId: r.movementId,
        amount: portion.toString(),
      });
      offsetLeft = offsetLeft.minus(portion);
    }
    if (offset.gt(0))
      await tx.contactLedgerEntry.createMany({
        data: [
          {
            userId,
            contactId: contact.id,
            currency: input.currency,
            amount: offset.negated().toString(),
            kind: "offset_credit",
            settlementId: settlement.id,
            description: `Compensación a favor: ${input.reason}`,
          },
          {
            userId,
            contactId: contact.id,
            currency: input.currency,
            amount: offset.toString(),
            kind: "offset_debt",
            settlementId: settlement.id,
            description: `Compensación en contra: ${input.reason}`,
          },
        ],
      });
    let remaining = requested;
    if (input.direction === "receive") {
      for (const r of await openRecoveries(
        tx,
        userId,
        contact.id,
        input.currency,
      )) {
        if (input.scope && !input.scope.recoveries.some((row) => row.id === r.id)) continue;
        if (remaining.isZero()) break;
        const portion = Decimal.min(remaining, r.amount.toString());
        const result = await settleRecovery(
          tx,
          userId,
          {
            recoveryId: r.id,
            accountToId: account!.id,
            amount: portion.toString(),
            clientMutationId: randomUUID(),
            description: input.reason,
          },
          { contactSettlementId: settlement.id },
        );
        const settled = await tx.recovery.findFirstOrThrow({
          where: {
            userId,
            settlementMovementId: result.settlementMovementId,
            status: "settled",
          },
        });
        changes.push({
          settledId: settled.id,
          movementId: r.movementId,
          amount: portion.toString(),
        });
        movementIds.push(result.settlementMovementId);
        if (result.paymentBucketId && new Decimal(result.reservedAmount).gt(0))
          funding.push({
            bucketId: result.paymentBucketId,
            amount: result.reservedAmount,
          });
        remaining = remaining.minus(portion);
      }
      if (remaining.gt(0)) {
        if (input.scope) return bad("El efectivo supera los recuperos seleccionados disponibles.");
        const receipt = await createMovement(
          tx,
          userId,
          {
            type: "income",
            accountToId: account!.id,
            amountTo: remaining.toString(),
            description: input.reason,
            clientMutationId: randomUUID(),
            ruleMode: "bypass",
          },
          { source: "contact_settlement" },
        );
        movementIds.push(receipt.id);
        await tx.contactLedgerEntry.create({
          data: {
            userId,
            contactId: contact.id,
            currency: input.currency,
            amount: remaining.negated().toString(),
            kind: "receipt",
            settlementId: settlement.id,
            sourceMovementId: receipt.id,
            description: input.reason,
          },
        });
      }
    } else if (input.direction === "pay") {
      const payment = await createMovement(
        tx,
        userId,
        {
          type: "expense",
          accountFromId: account!.id,
          amountFrom: requested.toString(),
          occurredAt,
          description: input.reason,
          clientMutationId: randomUUID(),
          ruleMode: "bypass",
        },
        { source: "contact_settlement" },
      );
      movementIds.push(payment.id);
      await tx.contactLedgerEntry.create({
        data: {
          userId,
          contactId: contact.id,
          currency: input.currency,
          amount: requested.toString(),
          kind: "payment",
          settlementId: settlement.id,
          sourceMovementId: payment.id,
          description: input.reason,
        },
      });
    }
    await tx.contactSettlement.update({
      where: { id: settlement.id },
      data: {
        detail: {
          recoveries: changes,
          funding,
          movementIds,
          offset: offset.toString(),
          ...(occurredAt ? { occurredAt } : {}),
          ...(input.scope ? { debts: input.scope.debts, scope: input.scope } : {}),
        },
      },
    });
    return { id: settlement.id };
  }, guard ? { isolationLevel: "Serializable" } : undefined);
}
export async function reverseContactSettlement(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof contactReversalInput>,
) {
  const input = contactReversalInput.parse(raw);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const previous = await tx.contactSettlement.findUnique({
      where: {
        userId_clientMutationId: {
          userId,
          clientMutationId: input.clientMutationId,
        },
      },
    });
    if (previous) {
      if (
        previous.reversesId !== input.id ||
        canonicalRequest(previous.request) !== canonicalRequest(input)
      )
        return bad("Clave usada por otra reversión.");
      return { id: previous.id };
    }
    const source = await tx.contactSettlement.findFirst({
      where: { id: input.id, userId },
      include: { entries: true },
    });
    if (!source || source.direction === "reverse" || source.reversedAt)
      return bad("La liquidación no puede revertirse otra vez.");
    const detail = source.detail as {
      recoveries: RecoveryChange[];
      funding: Funding[];
      movementIds: string[];
    };
    if (await tx.movement.count({ where: { userId, type: "purchase_refund", originalPurchaseId: { in: detail.recoveries.map((r) => r.movementId) } } }))
      return bad("La liquidación afecta compras con reintegros; no puede revertirse automáticamente.");
    for (const movementId of detail.movementIds) await assertNotNoncashReconciled(tx, userId, movementId);
    const fundTotals = new Map<string, Decimal>();
    // Later payment-method corrections preserve this receipt's original audit.
    // Their additional funding is linked to its cash movements and released
    // together with the receipt, under the same lock and reversal idempotency.
    const laterFunding = await tx.movement.findMany({ where: { userId,
      source: PAYMENT_RECOVERY_FUNDING, parentMovementId: { in: detail.movementIds },
    } });
    const funding = [...detail.funding, ...laterFunding.map(f => ({ bucketId: f.bucketToId!, amount: f.bucketDelta!.toString() }))];
    for (const f of funding)
      fundTotals.set(
        f.bucketId,
        (fundTotals.get(f.bucketId) ?? new Decimal(0)).plus(f.amount),
      );
    for (const [id, amount] of fundTotals)
      if ((await bucketSlicesFor(tx, id)).firm.lt(amount))
        return bad(
          "La reserva de ese cobro ya se utilizó. No puede revertirse automáticamente.",
        );
    const account = source.accountId
      ? await tx.account.findFirst({
          where: { id: source.accountId, userId, archivedAt: null },
        })
      : null;
    if (source.direction !== "offset" && !account)
      return bad(
        "La cuenta original debe estar activa para registrar la devolución.",
      );
    const reversal = await tx.contactSettlement.create({
      data: {
        userId,
        contactId: source.contactId,
        accountId: source.accountId,
        currency: source.currency,
        amount: source.amount,
        direction: "reverse",
        clientMutationId: input.clientMutationId,
        reversesId: source.id,
        request: input,
        detail: {},
      },
    });
    const movement = source.amount.gt(0)
      ? await createMovement(
          tx,
          userId,
          source.direction === "pay"
            ? {
                type: "income",
                accountToId: account!.id,
                amountTo: source.amount.toString(),
                description: `Reversión: ${input.reason}`,
                ruleMode: "bypass",
                clientMutationId: randomUUID(),
              }
            : {
                type: "expense",
                accountFromId: account!.id,
                amountFrom: source.amount.toString(),
                description: `Reversión: ${input.reason}`,
                ruleMode: "bypass",
                clientMutationId: randomUUID(),
              },
          { source: "contact_reversal" },
        )
      : null;
    for (const [id, amount] of fundTotals)
      await tx.movement.create({
        data: {
          userId,
          type: "bucket_transfer",
          source: "contact_reversal",
          bucketFromId: id,
          bucketDelta: amount.toString(),
          occurredAt: new Date(),
          parentMovementId: movement?.id,
          description: `Reversión de reserva: ${input.reason}`,
        },
      });
    for (const change of detail.recoveries) {
      const r = await tx.recovery.findFirst({
        where: { id: change.settledId, userId, status: "settled" },
      });
      if (!r || r.settlementKind === "reversed")
        return bad("El historial de recuperos ya cambió.");
      await tx.recovery.update({
        where: { id: r.id },
        data: { settlementKind: "reversed" },
      });
      await tx.recovery.create({
        data: {
          userId,
          movementId: change.movementId,
          currency: source.currency,
          amount: change.amount,
        },
      });
    }
    for (const entry of source.entries)
      await tx.contactLedgerEntry.create({
        data: {
          userId,
          contactId: source.contactId,
          currency: source.currency,
          amount: entry.amount.negated(),
          kind: entry.kind,
          settlementId: reversal.id,
          sourceMovementId: movement?.id,
          reversesEntryId: entry.id,
          description: `Reversión: ${input.reason}`,
        },
      });
    await tx.contactSettlement.update({
      where: { id: source.id },
      data: { reversedAt: new Date() },
    });
    await tx.contactSettlement.update({
      where: { id: reversal.id },
      data: {
        detail: { reverses: source.id, movementId: movement?.id ?? null },
      },
    });
    return { id: reversal.id };
  });
}
export async function reverseContactOpening(
  db: PrismaClient,
  userId: string,
  id: string,
  reason: string,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const entry = await tx.contactLedgerEntry.findFirst({
      where: { id, userId },
    });
    if (
      !entry ||
      entry.kind !== "adjustment" ||
      entry.sourceMovementId ||
      entry.settlementId ||
      entry.reversesEntryId
    )
      return bad(
        "Sólo se revierte aquí un saldo inicial manual. Las liquidaciones tienen su propio contramovimiento.",
      );
    const existing = await tx.contactLedgerEntry.findUnique({
      where: { reversesEntryId: entry.id },
    });
    if (existing) return { id: existing.id };
    const result = await tx.contactLedgerEntry.create({
      data: {
        userId,
        contactId: entry.contactId,
        currency: entry.currency,
        amount: entry.amount.negated(),
        kind: entry.amount.gt(0) ? "credit_adjustment" : "expense_debt",
        reversesEntryId: entry.id,
        description: `Reversión de saldo inicial: ${reason}`,
      },
    });
    return { id: result.id };
  });
}
