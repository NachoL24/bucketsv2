import Decimal from "decimal.js";
import type { Currency, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { calculateContactBalances, createContactLedgerEntry, normalizeContactName } from "./contact-ledger";

const CURRENCIES: Currency[] = ["ARS", "USD"];

type LedgerInput = {
  contactId: string;
  currency: Currency;
  amount: string;
  description?: string;
  sourceMovementId?: string;
};

export async function createContact(db: PrismaClient, userId: string, rawName: string) {
  const normalizedName = normalizeContactName(rawName);
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name) throw new TRPCError({ code: "BAD_REQUEST", message: "El nombre del contacto es obligatorio." });

  try {
    return await db.contact.create({ data: { userId, name, normalizedName } });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new TRPCError({ code: "CONFLICT", message: "Ya existe un contacto con ese nombre." });
    }
    throw error;
  }
}

export async function appendContactLedgerEntry(db: PrismaClient, userId: string, input: LedgerInput) {
  const contact = await db.contact.findFirst({ where: { id: input.contactId, userId } });
  if (!contact) throw new TRPCError({ code: "NOT_FOUND", message: "Contacto no encontrado." });
  if (contact.archivedAt) throw new TRPCError({ code: "BAD_REQUEST", message: "El contacto está archivado." });

  if (input.sourceMovementId) {
    const sourceMovement = await db.movement.findFirst({ where: { id: input.sourceMovementId, userId } });
    if (!sourceMovement) throw new TRPCError({ code: "NOT_FOUND", message: "Movimiento origen no encontrado." });
  }

  const entry = createContactLedgerEntry(input);
  return db.contactLedgerEntry.create({
    data: {
      contactId: contact.id,
      userId,
      currency: entry.currency as Currency,
      amount: entry.amount.toString(),
      description: entry.description,
      sourceMovementId: input.sourceMovementId,
    },
  });
}

export async function getContactDetail(db: PrismaClient, userId: string, contactId: string) {
  const contact = await db.contact.findFirst({
    where: { id: contactId, userId },
    include: { ledgerEntries: { orderBy: { sequence: "asc" }, include: {
      reversal: { select: { id: true } }, sourceMovement: { select: { type: true, source: true } },
    } } },
  });
  if (!contact) throw new TRPCError({ code: "NOT_FOUND", message: "Contacto no encontrado." });

  const runningBalances: Partial<Record<Currency, Decimal>> = {};
  const entries = contact.ledgerEntries.map((entry) => {
    const balanceAfter = (runningBalances[entry.currency] ?? new Decimal(0)).plus(entry.amount.toString());
    runningBalances[entry.currency] = balanceAfter;
    return {
      id: entry.id,
      currency: entry.currency,
      amount: entry.amount.toString(),
      description: entry.description,
      sourceMovementId: entry.sourceMovementId,
      canSelectForBudgetOffset: !entry.reversal && !entry.reversesEntryId && entry.sourceMovement?.type === "contact_expense" &&
        (entry.kind === "expense_debt" || (entry.kind === "adjustment" && entry.sourceMovement.source !== "recovery")) && entry.amount.lt(0),
      createdAt: entry.createdAt,
      balanceAfter: balanceAfter.toString(),
    };
  });

  return { id: contact.id, name: contact.name, entries };
}

export async function listContactsWithBalances(db: PrismaClient, userId: string) {
  const contacts = await db.contact.findMany({
    where: { userId, archivedAt: null },
    include: { ledgerEntries: { orderBy: { createdAt: "asc" } } },
    orderBy: { name: "asc" },
  });

  return contacts.map((contact) => {
    const rawBalances = calculateContactBalances(
      contact.ledgerEntries.map((entry) => ({
        contactId: entry.contactId,
        currency: entry.currency,
        amount: entry.amount.toString(),
      })),
    )[contact.id] ?? {};

    const balances = CURRENCIES.flatMap((currency) => {
      const amount = rawBalances[currency];
      if (!amount || amount.isZero()) return [];
      return [{
        currency,
        amount: amount.toString(),
        direction: amount.gt(0) ? "contact_owes_user" as const : "user_owes_contact" as const,
      }];
    });

    return { id: contact.id, name: contact.name, balances };
  });
}
