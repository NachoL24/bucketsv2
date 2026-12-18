import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import { personalCost, neutralFinancialSources } from "./personal-cost";
import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { fromZonedTime } from "date-fns-tz";
import {
  historyFilters,
  type HistoryFilters,
} from "@/features/movements/filters";

export async function movementHistoryWhere(
  db: PrismaClient,
  userId: string,
  raw: HistoryFilters,
) {
  const input = historyFilters.parse(raw);
  const conditions: Prisma.MovementWhereInput[] = [];
  if (input.accountId)
    conditions.push({
      OR: [
        { accountFromId: input.accountId },
        { accountToId: input.accountId },
      ],
    });
  if (input.bucketId)
    conditions.push({
      OR: [
        { bucketId: input.bucketId },
        { bucketFromId: input.bucketId },
        { bucketToId: input.bucketId },
      ],
    });
  if (input.currency) {
    const currency = input.currency;
    conditions.push(input.financialFlow === "expense" ? { OR: [
      { type: "expense", currencyFrom: currency },
      { source: NONCASH_RECONCILIATION, bucket: { currency } },
      { source: "recovery_cancellation", currencyTo: currency },
      { type: "credit_expense", currencyTo: currency },
      { type: "contact_expense", bucket: { currency } },
      { type: "purchase_refund", OR: [{ currencyFrom: currency }, { currencyTo: currency }] },
    ] } : input.financialFlow === "income" ? { currencyTo: currency } : {
      OR: [{ currencyFrom: currency }, { currencyTo: currency }, { bucket: { currency } }],
    });
  }
  if (input.installments) conditions.push({ installment: { isNot: null } });
  if (input.financialFlow)
    conditions.push({
      ...(input.financialFlow === "income" ? { type: "income" as const } : { OR: [{ type: { in: ["expense", "credit_expense", "contact_expense", "purchase_refund"] as Prisma.EnumMovementTypeFilter["in"] } }, { source: { in: ["recovery_cancellation", NONCASH_RECONCILIATION] } }] }),
      source: { notIn: [...neutralFinancialSources] },
    });
  if (input.type) conditions.push({ type: input.type });
  if (input.source) conditions.push({ source: input.source });
  if (input.shared !== undefined) {
    // Contact-paid expenses have no legacy sharedWith label.
    const shared: Prisma.MovementWhereInput = { OR: [
      { sharedWith: { not: null } },
      { type: "contact_expense" },
    ] };
    conditions.push(input.shared ? shared : { NOT: shared });
  }
  if (input.pendingRecovery)
    conditions.push({ recoveries: { some: { status: "open" } } });
  if (input.uncategorized)
    conditions.push({
      type: { in: ["expense", "credit_expense"] },
      bucketId: null,
    });
  if (input.start || input.end) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true },
    });
    const nextDate = input.end ? new Date(`${input.end}T12:00:00Z`) : null;
    if (nextDate) nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    conditions.push({
      occurredAt: {
        ...(input.start
          ? { gte: fromZonedTime(`${input.start}T00:00:00`, user.timezone) }
          : {}),
        ...(nextDate
          ? {
              lt: fromZonedTime(
                `${nextDate.toISOString().slice(0, 10)}T00:00:00`,
                user.timezone,
              ),
            }
          : {}),
      },
    });
  }
  if (input.q) {
    const q = input.q;
    const amount = /^\d+(?:[.,]\d{1,4})?$/.test(q)
      ? new Decimal(q.replace(",", ".")).toString()
      : null;
    conditions.push({
      OR: [
        { description: { contains: q, mode: "insensitive" } },
        { sharedWith: { contains: q, mode: "insensitive" } },
        { notes: { contains: q, mode: "insensitive" } },
        ...(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
          q,
        )
          ? [{ id: q }]
          : []),
        ...(amount
          ? [
              { amountFrom: amount },
              { amountTo: amount },
              { aRecuperar: amount },
            ]
          : []),
      ],
    });
  }
  return {
    input,
    where: { userId, AND: conditions } satisfies Prisma.MovementWhereInput,
  };
}
const include = {
  ruleAudits: {
    take: 1,
    orderBy: { createdAt: "desc" },
    select: { reason: true, rule: { select: { name: true } } },
  },
  accountFrom: { select: { name: true } },
  accountTo: { select: { name: true } },
  bucket: { select: { name: true, currency: true } },
} satisfies Prisma.MovementInclude;
const historyInclude = {
  ...include,
  contactLedgerEntries: {
    where: { kind: "expense_debt" },
    select: { contactId: true, contact: { select: { name: true } } },
  },
} satisfies Prisma.MovementInclude;
type Row = Prisma.MovementGetPayload<{ include: typeof include }>;

function contactPaidBy(row: Prisma.MovementGetPayload<{ include: typeof historyInclude }>) {
  if (row.type !== "contact_expense") return null;
  const payers = new Map(row.contactLedgerEntries.map(({ contactId, contact }) => [contactId, contact.name]));
  return payers.size === 1 ? payers.values().next().value ?? null : null;
}
function dto(row: Row) {
  const cost = personalCost(row);
  return {
    ownAmount: cost?.amount.toString() ?? null,
    ownCurrency: cost?.currency ?? null,
    originalPurchaseId: row.originalPurchaseId,
    id: row.id,
    type: row.type,
    occurredAt: row.occurredAt.toISOString(),
    description: row.description,
    ruleInfo: row.ruleAudits[0]
      ? {
          name: row.ruleAudits[0].rule?.name ?? "Corrección manual",
          reason: row.ruleAudits[0].reason,
        }
      : null,
    accountFromId: row.accountFromId,
    accountToId: row.accountToId,
    bucketId: row.bucketId,
    accountFrom: row.accountFrom?.name ?? null,
    accountTo: row.accountTo?.name ?? null,
    bucket: row.bucket?.name ?? null,
    currencyFrom: row.currencyFrom,
    currencyTo: row.currencyTo,
    amountFrom: row.amountFrom?.toString() ?? null,
    amountTo: row.amountTo?.toString() ?? null,
    sharedWith: row.sharedWith,
    aRecuperar: row.aRecuperar?.toString() ?? null,
    source: row.source,
  };
}
export async function searchMovements(
  db: PrismaClient,
  userId: string,
  raw: HistoryFilters,
) {
  const { input, where } = await movementHistoryWhere(db, userId, raw);
  return db.$transaction(
    async (tx) => {
      const [rows, count, outgoing, incoming, accounts, buckets] =
        await Promise.all([
          tx.movement.findMany({
            where,
            include: historyInclude,
            orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
            skip: input.page * 50,
            take: 50,
          }),
          tx.movement.count({ where }),
          tx.movement.groupBy({
            by: ["currencyFrom"],
            where: { AND: [where, { accountFromId: { not: null } }] },
            _sum: { amountFrom: true },
          }),
          tx.movement.groupBy({
            by: ["currencyTo"],
            where: { AND: [where, { accountToId: { not: null } }] },
            _sum: { amountTo: true },
          }),
          tx.account.findMany({
            where: { userId },
            select: { id: true, name: true },
          }),
          tx.bucket.findMany({
            where: { userId },
            select: { id: true, name: true },
          }),
        ]);
      return {
        rows: rows.map(row => {
          const paidByContact = contactPaidBy(row);
          return { ...dto(row), ...(paidByContact ? { paidByContact } : {}) };
        }),
        count,
        page: input.page,
        accounts,
        buckets,
        totals: (["ARS", "USD"] as const)
          .filter((currency) => !input.currency || input.currency === currency)
          .map((currency) => ({
            currency,
            outgoing:
              outgoing
                .find((row) => row.currencyFrom === currency)
                ?._sum.amountFrom?.toString() ?? "0",
            incoming:
              incoming
                .find((row) => row.currencyTo === currency)
                ?._sum.amountTo?.toString() ?? "0",
          })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+@\-]/.test(text) && !/^-?\d+(?:\.\d+)?$/.test(text))
    text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export async function exportMovements(
  db: PrismaClient,
  userId: string,
  input: HistoryFilters,
) {
  const { where } = await movementHistoryWhere(db, userId, input);
  const rows = await db.movement.findMany({
    where,
    include,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: 10001,
  });
  if (rows.length > 10000)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Filtrá un período más corto: máximo 10000 movimientos por exportación.",
    });
  const values = rows.map(dto);
  const columns = [
    "id",
    "occurredAt",
    "type",
    "ownAmount",
    "ownCurrency",
    "description",
    "accountFromId",
    "accountToId",
    "bucketId",
    "accountFrom",
    "accountTo",
    "bucket",
    "amountFrom",
    "currencyFrom",
    "amountTo",
    "currencyTo",
    "sharedWith",
    "aRecuperar",
    "source",
  ] as const;
  return {
    csv:
      "\uFEFF" +
      [
        columns.map(csvCell).join(","),
        ...values.map((row) =>
          columns.map((key) => csvCell(row[key])).join(","),
        ),
      ].join("\r\n"),
    count: rows.length,
  };
}
