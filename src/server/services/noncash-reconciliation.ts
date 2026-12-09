import { NONCASH_RECONCILIATION } from "@/lib/noncash-reconciliation";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { money } from "@/lib/money";
import { bucketPeriodKey } from "./buckets";
import { withBudgetLock } from "./budget-lock";

const amount = z.string().regex(/^\d{1,13}(?:\.\d{1,4})?$/);
const id = z.string().uuid().transform(x => x.toLowerCase());
const inputSchema = z.object({
  bucketId: id,
  expenseIds: z.array(id).min(1).max(20),
  receiptId: id,
  priorPeriodReceipt: amount,
  creditOpening: amount,
  creditClosing: amount,
  label: z.string().trim().min(1).max(160),
}).strict().refine(x => new Set(x.expenseIds).size === x.expenseIds.length && !x.expenseIds.includes(x.receiptId), "No se pueden repetir movimientos.");
type Input = z.infer<typeof inputSchema>;
const confirmationSchema = z.object({ reconciliation: inputSchema, previewToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

export function reconcileNoncashAmounts(cashPaid: string, receipt: string, input: Pick<Input, "priorPeriodReceipt" | "creditOpening" | "creditClosing">) {
  const paid = money(cashPaid);
  const collected = money(receipt);
  const prior = money(input.priorPeriodReceipt);
  if (prior.gt(collected)) throw new Error("El cobro anterior no puede superar la transferencia.");
  const current = collected.minus(prior);
  const creditChange = money(input.creditClosing).minus(input.creditOpening);
  const delta = current.plus(creditChange);
  const cost = paid.minus(delta);
  if (delta.abs().gte("100000000000000")) throw new Error("El ajuste supera el máximo admitido.");
  if (cost.lt(0)) throw new Error("La conciliación no puede dejar un costo propio negativo.");
  return {
    cashPaid: paid.toFixed(), receipt: collected.toFixed(), currentPeriodReceipt: current.toFixed(),
    priorPeriodReceipt: prior.toFixed(), creditOpening: money(input.creditOpening).toFixed(),
    creditClosing: money(input.creditClosing).toFixed(), creditChange: creditChange.toFixed(),
    personalCost: cost.toFixed(), bankNetOut: paid.minus(collected).toFixed(), bucketDelta: delta.toFixed(),
  };
}

async function preview(db: Prisma.TransactionClient, userId: string, raw: Input) {
  const { expenseIds, ...rest } = raw;
  const input = { ...rest, expenseIds: [...expenseIds].sort() };
  const [user, bucket, rows, receipt] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    db.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null, paymentForAccounts: { none: {} } } }),
    db.movement.findMany({ where: { id: { in: input.expenseIds }, userId }, orderBy: { id: "asc" },
      include: { purchaseRefunds: { select: { id: true }, take: 1 } } }),
    db.movement.findFirst({ where: { id: input.receiptId, userId, source: "contact_settlement", type: "income" },
      include: { contactLedgerEntries: { where: { settlement: { is: { reversedAt: null } } }, select: { id: true }, take: 1 } } }),
  ]);
  if (!bucket || !receipt?.amountTo?.gt(0) || !receipt.accountToId || !receipt.contactLedgerEntries.length || receipt.currencyTo !== bucket.currency ||
    rows.length !== input.expenseIds.length ||
    rows.some(row => row.type !== "expense" || row.bucketId !== bucket.id || row.accountFromId !== receipt.accountToId ||
      row.currencyFrom !== bucket.currency || !row.amountFrom?.gt(0) || !row.bucketDelta?.eq(row.amountFrom.negated()) ||
      row.reserveDelta != null || row.aRecuperar?.gt(0) || row.purchaseRefunds.length))
    throw new Error("Se requieren gastos brutos sin recupero ni devolución y un cobro vigente en la misma cuenta y moneda.");
  const month = bucketPeriodKey(receipt.occurredAt, user.timezone).slice(0, 7);
  if (month !== bucketPeriodKey(new Date(), user.timezone).slice(0, 7) || rows.some(row => bucketPeriodKey(row.occurredAt, user.timezone).slice(0, 7) !== month))
    throw new Error("Los movimientos deben pertenecer al mes actual.");
  const latestDate = new Date(Math.max(...[receipt, ...rows].map(x => x.occurredAt.getTime())));
  if (latestDate > new Date()) throw new Error("No se pueden conciliar movimientos futuros.");
  const [closed, reset, duplicate] = await Promise.all([
    db.budgetMonthClose.findUnique({ where: { userId_month: { userId, month } } }),
    db.budgetReset.findUnique({ where: { userId_month: { userId, month } } }),
    db.movement.findFirst({ where: { userId, source: NONCASH_RECONCILIATION,
      OR: [receipt.id, ...input.expenseIds].map(id => ({ notes: { contains: id } })) } }),
  ]);
  if (closed || (reset && [receipt, ...rows].some(row => row.occurredAt <= reset.cutoff)))
    throw new Error("La conciliación no puede modificar un mes cerrado o cruzar un reinicio aplicado.");
  const amounts = reconcileNoncashAmounts(rows.reduce((sum, row) => sum.plus(row.amountFrom!.toString()), money(0)).toFixed(), receipt.amountTo.toString(), input);
  const snapshot = { input, userId, month, currency: bucket.currency, occurredAt: latestDate.toISOString(), amounts,
    versions: [...rows, receipt].map(row => row.updatedAt.toISOString()) };
  const previewToken = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  if (duplicate && !duplicate.notes?.includes(previewToken)) throw new Error("Uno de esos movimientos ya fue conciliado.");
  return { snapshot, previewToken, movementId: duplicate?.id ?? null };
}

export async function previewNoncashReconciliation(db: PrismaClient, userId: string, raw: unknown) {
  return preview(db, userId, inputSchema.parse(raw));
}

export async function confirmNoncashReconciliation(db: PrismaClient, userId: string, raw: unknown) {
  const { reconciliation, previewToken } = confirmationSchema.parse(raw);
  return withBudgetLock(db, userId, async tx => {
    const plan = await preview(tx, userId, reconciliation);
    if (previewToken !== plan.previewToken) throw new Error("La vista previa cambió; volvé a revisarla.");
    if (plan.movementId) return plan;
    const row = await tx.movement.create({ data: {
      userId, bucketId: reconciliation.bucketId, type: "adjustment",
      source: NONCASH_RECONCILIATION, description: reconciliation.label,
      occurredAt: new Date(plan.snapshot.occurredAt), bucketDelta: plan.snapshot.amounts.bucketDelta,
      notes: JSON.stringify({ previewToken, ...plan.snapshot, userId: undefined }),
    } });
    return { ...plan, movementId: row.id };
  });
}

export async function assertNotNoncashReconciled(db: Prisma.TransactionClient, userId: string, movementId: string) {
  if (await db.movement.findFirst({ where: { userId, source: NONCASH_RECONCILIATION, notes: { contains: movementId } }, select: { id: true } }))
    throw new Error("El movimiento ya forma parte de una conciliación del sobre.");
}
