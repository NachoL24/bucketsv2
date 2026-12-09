import { assertNotNoncashReconciled } from "./noncash-reconciliation";
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { money } from "@/lib/money";
import { moneyString } from "@/lib/validators";

const amount = moneyString.refine((v) => {
  const n = money(v);
  return n.gte(0) && n.lt("100000000000000") && n.decimalPlaces() <= 4;
}, "Usá un importe no negativo de hasta cuatro decimales.").transform((v) => money(v).toString());
export const purchaseRefundInput = z.object({
  purchaseId: z.string().uuid(),
  amount: amount.refine((v) => money(v).gt(0), "El reintegro debe ser positivo."),
  // Explicit allocation matters for mixed carts: the returned item's split
  // need not match the overall purchase's ratio.
  contactAmount: amount,
  occurredAt: z.string().datetime({ offset: true }).transform((v) => new Date(v).toISOString()),
  description: z.string().trim().min(1).max(500),
  clientMutationId: z.string().uuid(),
}).strict();
export const purchaseRefundListInput = z.object({ purchaseId: z.string().uuid() }).strict();
function bad(message: string): never { throw new TRPCError({ code: "BAD_REQUEST", message }); }

export async function listPurchaseRefunds(db: PrismaClient, userId: string, purchaseId: string) {
  const purchase = await db.movement.findFirst({ where: { id: purchaseId, userId } });
  if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Compra no encontrada." });
  const refunds = await db.movement.findMany({
    where: { userId, originalPurchaseId: purchaseId, type: "purchase_refund" },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });
  return { purchaseId, refunds: refunds.map((r) => ({
    id: r.id, occurredAt: r.occurredAt.toISOString(), description: r.description,
    amount: (r.amountFrom ?? r.amountTo)!.toString(), contactAmount: r.aRecuperar!.toString(),
    currency: r.currencyFrom ?? r.currencyTo, clientMutationId: r.clientMutationId,
  })) };
}

/** A real merchant refund, never income, a contact receipt, or a bank transfer.
 * Does not fund categories or release card reserves automatically. In particular,
 * a paid card's credit balance is not spendable cash. Budget reallocation remains
 * an explicit operation after reviewing the resulting card coverage.
 */
export async function createPurchaseRefund(db: PrismaClient, userId: string, raw: z.input<typeof purchaseRefundInput>) {
  const input = purchaseRefundInput.parse(raw);
  const total = money(input.amount), contactAmount = money(input.contactAmount);
  if (contactAmount.gt(total)) bad("La parte del contacto supera el reintegro.");
  const ownAmount = total.minus(contactAmount);
  return db.$transaction(async (tx) => {
    // Same lock as receipts, contact settlements and deletion. Serializes both
    // retry keys and cumulative refund limits, including concurrent different keys.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const previous = await tx.movement.findUnique({ where: { userId_clientMutationId: { userId, clientMutationId: input.clientMutationId } } });
    if (previous) {
      const receipt = previous.type === "purchase_refund" && previous.notes ? JSON.parse(previous.notes) : null;
      if (!receipt || JSON.stringify(receipt.request) !== JSON.stringify(input))
        throw new TRPCError({ code: "CONFLICT", message: "La clave sólo puede reutilizarse para el mismo reintegro." });
      return receipt.result as PurchaseRefundResult;
    }
    await assertNotNoncashReconciled(tx, userId, input.purchaseId);
    const purchase = await tx.movement.findFirst({
      where: { id: input.purchaseId, userId },
      include: { convertedSeries: true, accountFrom: true, accountTo: true, contactLedgerEntries: true, recoveries: true, purchaseRefunds: true },
    });
    if (purchase?.convertedSeries) bad("La compra convertida a cuotas requiere una reversión contable específica antes de reintegrar.");
    if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Compra no encontrada." });
    if (!["expense", "credit_expense"].includes(purchase.type) || ["contact_settlement", "contact_reversal", "recovery"].includes(purchase.source))
      bad("Sólo se reintegran compras pagadas por vos en efectivo/cuenta o tarjeta.");
    if (new Date(input.occurredAt) < purchase.occurredAt) bad("El reintegro no puede preceder a la compra.");
    if (purchase.recoveries.some((r) => r.status === "cancelled" || r.settlementKind === "non_monetary"))
      bad("La compra tiene recuperos cancelados sin cobro; requiere revisión antes de reintegrar.");
    const card = purchase.type === "credit_expense";
    const account = card ? purchase.accountTo : purchase.accountFrom;
    if (!account || account.userId !== userId || (card ? account.type !== "credit_card" : account.type === "credit_card"))
      bad("La cuenta original no es válida.");
    const gross = money((card ? purchase.amountTo : purchase.amountFrom)!.toString());
    const originalContact = money(purchase.aRecuperar?.toString() ?? "0");
    let alreadyTotal = money("0"), alreadyContact = money("0");
    for (const r of purchase.purchaseRefunds) {
      alreadyTotal = alreadyTotal.plus((r.amountFrom ?? r.amountTo)!.toString());
      alreadyContact = alreadyContact.plus(r.aRecuperar?.toString() ?? "0");
    }
    if (alreadyTotal.plus(total).gt(gross)) bad("El total reintegrado supera la compra.");
    if (alreadyContact.plus(contactAmount).gt(originalContact)) bad("El reintegro del contacto supera su parte original.");
    if (alreadyTotal.minus(alreadyContact).plus(ownAmount).gt(gross.minus(originalContact)))
      bad("El reintegro propio supera tu parte original.");
    const originalEntries = purchase.contactLedgerEntries.filter((e) => money(e.amount.toString()).gt(0));
    const contactIds = new Set(originalEntries.map((e) => e.contactId));
    if (contactAmount.gt(0) && contactIds.size !== 1)
      bad("Vinculá primero la compra a un único contacto en la cuenta corriente.");
    const contactId = originalEntries[0]?.contactId;
    const open = purchase.recoveries.filter((r) => r.status === "open").sort((a, b) => a.id.localeCompare(b.id));
    const outstanding = open.reduce((sum, r) => sum.plus(r.amount.toString()), money("0"));
    const cancelled = Decimal.min(contactAmount, outstanding);
    const owedBack = contactAmount.minus(cancelled);
    const id = randomUUID();
    const result: PurchaseRefundResult = {
      movementId: id, purchaseId: purchase.id, accountId: account.id, currency: account.currency,
      amount: total.toString(), ownAmount: ownAmount.toString(), contactAmount: contactAmount.toString(),
      recoveryReduction: cancelled.toString(), contactCredit: owedBack.toString(),
      budgetPolicy: "unchanged", paymentBucketId: card ? account.paymentBucketId : null,
    };
    await tx.movement.create({ data: {
      id, userId, type: "purchase_refund", source: "purchase_refund", originalPurchaseId: purchase.id,
      occurredAt: input.occurredAt, description: input.description, clientMutationId: input.clientMutationId,
      ...(card ? { accountFromId: account.id, amountFrom: total.toString(), currencyFrom: account.currency }
        : { accountToId: account.id, amountTo: total.toString(), currencyTo: account.currency }),
      bucketId: purchase.bucketId, aRecuperar: contactAmount.toString(), sharedWith: purchase.sharedWith,
      notes: JSON.stringify({ request: input, result }),
    } });
    let left = cancelled;
    for (const r of open) {
      if (left.isZero()) break;
      const portion = Decimal.min(left, r.amount.toString());
      if (portion.equals(r.amount.toString())) {
        await tx.recovery.update({ where: { id: r.id }, data: { status: "settled", settlementKind: "refund", settlementMovementId: id, settledAt: input.occurredAt } });
      } else {
        await tx.recovery.update({ where: { id: r.id }, data: { amount: money(r.amount.toString()).minus(portion).toString() } });
        await tx.recovery.create({ data: { userId, movementId: purchase.id, amount: portion.toString(), currency: r.currency, status: "settled", settlementKind: "refund", settlementMovementId: id, settledAt: input.occurredAt } });
      }
      left = left.minus(portion);
    }
    if (contactId) {
      for (const [kind, value] of [["credit_adjustment", cancelled], ["expense_debt", owedBack]] as const) {
        if (value.gt(0)) await tx.contactLedgerEntry.create({ data: {
          userId, contactId, currency: account.currency, amount: value.negated().toString(),
          kind, sourceMovementId: id, description: input.description,
        } });
      }
    }
    return result;
  });
}
export type PurchaseRefundResult = {
  movementId: string; purchaseId: string; accountId: string; currency: string;
  amount: string; ownAmount: string; contactAmount: string; recoveryReduction: string; contactCredit: string;
  budgetPolicy: "unchanged"; paymentBucketId: string | null;
};
