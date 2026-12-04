import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { money } from "@/lib/money";

export const statementDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Fecha de calendario inválida");

const uuid = z.string().uuid();
const dayOfMonth = z.number().int().min(1).max(31);
const amount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/).refine((value) => money(value).gt(0));
const entry = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("charge"), movementId: uuid }).strict(),
  z.object({ kind: z.literal("payment"), movementId: uuid, amountApplied: amount }).strict(),
]);
export const saveCardCycleInput = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("unlink"), cardId: uuid, movementIds: z.array(uuid).min(1).max(100) }).strict(),
  z.object({ mode: z.literal("defaults"), cardId: uuid, closingDay: dayOfMonth.nullable(), dueDay: dayOfMonth.nullable() }).strict(),
  z.object({ mode: z.literal("statement"), cardId: uuid, closedOn: statementDate,
    dueOn: statementDate, entries: z.array(entry).max(100).default([]) }).strict(),
]);
export const listCardCyclesInput = z.object({ cardId: uuid }).strict();
export const calendarDay = (value: Date) => value.toISOString().slice(0, 10);
export function localCardDay(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
}

function bad(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

async function ownedCard(tx: Prisma.TransactionClient, userId: string, cardId: string) {
  const card = await tx.account.findFirst({
    where: { id: cardId, userId, type: "credit_card", archivedAt: null },
    select: { id: true, currency: true, cardClosingDay: true, cardDueDay: true },
  });
  if (!card) throw new TRPCError({ code: "NOT_FOUND", message: "Tarjeta no encontrada." });
  return card;
}

const shape = (s: { id: string; closedOn: Date; dueOn: Date }) =>
  ({ id: s.id, closedOn: calendarDay(s.closedOn), dueOn: calendarDay(s.dueOn) });

export async function listCardCycles(db: PrismaClient, userId: string, input: z.infer<typeof listCardCyclesInput>) {
  return db.$transaction(async (tx) => {
    const card = await ownedCard(tx, userId, input.cardId);
    const statements = await tx.cardStatement.findMany({
      where: { accountId: card.id }, orderBy: { closedOn: "desc" }, take: 24,
      select: { id: true, closedOn: true, dueOn: true, entries: {
        orderBy: { movementId: "asc" },
        select: { movementId: true, kind: true, amountApplied: true },
      } },
    });
    return {
      cardId: card.id, currency: card.currency,
      suggestedClosingDay: card.cardClosingDay, suggestedDueDay: card.cardDueDay,
      statements: statements.map((s) => ({ ...shape(s), entries: s.entries.map((e) =>
        ({ ...e, amountApplied: e.amountApplied?.toString() ?? null })) })),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export function saveCardCycle(db: PrismaClient, userId: string, input: z.infer<typeof saveCardCycleInput>) {
  return db.$transaction(async (tx) => {
    const card = await ownedCard(tx, userId, input.cardId);
    if (input.mode === "defaults") {
      if ((input.closingDay === null) !== (input.dueDay === null)) bad("Completá o quitá los dos días habituales.");
      await tx.account.update({ where: { id: card.id }, data: {
        cardClosingDay: input.closingDay, cardDueDay: input.dueDay,
      } });
      return { cardId: card.id, suggestedClosingDay: input.closingDay, suggestedDueDay: input.dueDay };
    }
    if (input.mode === "unlink") {
      const result = await tx.cardStatementEntry.deleteMany({
        where: { movementId: { in: input.movementIds }, statement: { is: { accountId: card.id } }, movement: { is: { userId } } },
      });
      return { cardId: card.id, unlinkedCount: result.count, ledgerChanged: false };
    }
    if (input.closedOn >= input.dueOn) bad("El vencimiento debe ser posterior al cierre.");
    const ids = [...new Set(input.entries.map((item) => item.movementId))];
    if (ids.length !== input.entries.length) bad("No se puede vincular dos veces el mismo movimiento.");
    const movements = ids.length === 0 ? [] : await tx.movement.findMany({
      where: { id: { in: ids }, userId, accountToId: card.id, currencyTo: card.currency },
      select: { id: true, occurredAt: true, type: true, amountTo: true, cardStatementEntry: {
        select: { statementId: true },
      } },
    });
    const found = new Map(movements.map((m) => [m.id, m]));
    const s = await tx.cardStatement.upsert({
      where: { accountId_closedOn: { accountId: card.id, closedOn: new Date(input.closedOn) } },
      create: { accountId: card.id, closedOn: new Date(input.closedOn), dueOn: new Date(input.dueOn) },
      update: { dueOn: new Date(input.dueOn) },
    });
    for (const item of input.entries) {
      const m = found.get(item.movementId);
      if (!m || !m.amountTo || !money(m.amountTo.toString()).gt(0)) bad("Movimiento de tarjeta no encontrado.");
      const existing = m.cardStatementEntry;
      if (existing && existing.statementId !== s.id) bad("El movimiento ya pertenece a otro resumen.");
      const date = localCardDay(m.occurredAt);
      const amountApplied = item.kind === "payment" ? item.amountApplied : null;
      if (item.kind === "payment") {
        if (m.type !== "credit_payment" || date < input.closedOn ||
            money(item.amountApplied).gt(m.amountTo.toString())) bad("El pago o su importe no corresponde a este resumen.");
      } else if (m.type !== "credit_expense" || date > input.closedOn) {
        bad("El cargo no puede estar en un resumen cerrado antes de la compra.");
      }
      await tx.cardStatementEntry.upsert({
        where: { movementId: m.id },
        create: { movementId: m.id, statementId: s.id, kind: item.kind, amountApplied },
        update: { kind: item.kind, amountApplied },
      });
    }
    return { cardId: card.id, statement: shape(s), linkedMovements: ids, ledgerChanged: false };
  }, { isolationLevel: "Serializable" });
}
