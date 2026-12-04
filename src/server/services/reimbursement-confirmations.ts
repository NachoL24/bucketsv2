import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { z } from "zod";

import { money } from "@/lib/money";
import { calendarDay, localCardDay, statementDate } from "./card-statements";

const recoveryId = z.string().uuid();
const positiveAmount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine((value) => money(value).gt(0));

export const saveReimbursementConfirmationInput = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("confirm"), recoveryId, amount: positiveAmount, receivedBy: statementDate }).strict(),
  z.object({ mode: z.literal("clear"), recoveryId }).strict(),
]);

export const listReimbursementConfirmationsInput = z.object({}).strict();

type ConfirmationInput = z.infer<typeof saveReimbursementConfirmationInput>;

function invalid(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

function ownedRecovery(userId: string) {
  return { userId, movement: { is: { userId } } };
}

/** Pure: later reductions are credited against the confirmed portion first. */
export function uncollectedConfirmedAmount(confirmed: string, basis: string, currentlyOpen: string) {
  const current = money(currentlyOpen);
  const original = money(basis);
  if (current.gt(original)) return money("0");
  return Decimal.max(0, Decimal.min(current, money(confirmed).minus(original.minus(current))));
}

export function saveReimbursementConfirmation(db: PrismaClient, userId: string, input: ConfirmationInput, now = new Date()) {
  return db.$transaction(async (tx) => {
    const scope = { ...ownedRecovery(userId), id: input.recoveryId };
    if (input.mode === "clear") {
      const { count } = await tx.recovery.updateMany({ where: scope, data: {
        confirmedAmount: null, confirmedAgainstAmount: null, confirmedReceivedBy: null,
      } });
      if (!count) throw new TRPCError({ code: "NOT_FOUND", message: "Recupero no encontrado." });
      return { recoveryId: input.recoveryId, confirmed: false, ledgerChanged: false };
    }

    if (input.receivedBy < localCardDay(now)) invalid("La fecha de reintegro confirmado ya pasó.");
    const r = await tx.recovery.findFirst({ where: { ...scope, status: "open" }, select: {
      amount: true, currency: true, movement: { select: {
        type: true, currencyTo: true, accountTo: { select: { userId: true, archivedAt: true, type: true, currency: true } },
      } },
    } });
    if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "Recupero pendiente no encontrado." });
    const card = r.movement.accountTo;
    if (r.movement.type !== "credit_expense" || r.movement.currencyTo !== r.currency ||
        !card || card.userId !== userId || card.archivedAt || card.type !== "credit_card" || card.currency !== r.currency) {
      invalid("El recupero no corresponde a un cargo de tarjeta activo de la misma moneda.");
    }
    const basis = r.amount.toString();
    if (money(input.amount).gt(basis)) invalid("El importe confirmado supera el saldo pendiente.");
    const result = await tx.recovery.updateMany({ where: { ...scope, status: "open", amount: basis }, data: {
      confirmedAmount: input.amount, confirmedAgainstAmount: basis, confirmedReceivedBy: new Date(input.receivedBy),
    } });
    if (result.count !== 1) throw new TRPCError({ code: "CONFLICT", message: "Cambió el saldo del recupero. Volvé a consultarlo." });
    return { recoveryId: input.recoveryId, confirmed: true, amount: input.amount, currency: r.currency,
      receivedBy: input.receivedBy, ledgerChanged: false };
  }, { isolationLevel: "Serializable" });
}

export async function readSavedReimbursementConfirmations(
  tx: Prisma.TransactionClient, userId: string, openOnly: boolean, now = new Date(),
) {
  const rows = await tx.recovery.findMany({
    where: { ...ownedRecovery(userId), confirmedAmount: { not: null }, ...(openOnly ? { status: "open" as const } : {}) },
    select: { id: true, status: true, currency: true, amount: true, confirmedAmount: true, confirmedAgainstAmount: true,
      confirmedReceivedBy: true },
    orderBy: [{ confirmedReceivedBy: "asc" }, { id: "asc" }],
  });
  const today = localCardDay(now);
  return rows.flatMap((r) => {
    if (!r.confirmedAmount || !r.confirmedAgainstAmount || !r.confirmedReceivedBy) return [];
    const receivedBy = calendarDay(r.confirmedReceivedBy);
    const amount = r.confirmedAmount.toString();
    const remainingConfirmed = uncollectedConfirmedAmount(amount, r.confirmedAgainstAmount.toString(), r.amount.toString());
    const status = r.status !== "open" ? r.status : receivedBy < today ? "expired" : remainingConfirmed.isZero()
      ? "no_confirmed_amount_remaining" : "confirmed";
    return [{ recoveryId: r.id, amount, receivedBy, currency: r.currency,
      remainingConfirmedAmount: r.status === "open" ? remainingConfirmed.toString() : "0", status }];
  });
}

export function listReimbursementConfirmations(db: PrismaClient, userId: string) {
  return readSavedReimbursementConfirmations(db, userId, false);
}
