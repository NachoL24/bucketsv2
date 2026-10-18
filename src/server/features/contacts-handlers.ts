import {
  contactWorkspace,
  settleContact,
  contactSettlementInput,
  reverseContactSettlement,
  contactReversalInput,
  migrateContactRecovery,
  migrationInput,
  reverseContactOpening,
} from "./contact-settlements";
import {
  createContact,
  appendContactLedgerEntry,
} from "@/server/services/contacts";
import {
  amountInput,
  currencyInput,
  reasonInput,
} from "@/features/shared/validation";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
export function contactsHandlers(db: PrismaClient, userId: string) {
  return {
    contactsWorkspace: (input: unknown) =>
      contactWorkspace(
        db,
        userId,
        z.object({ contactId: z.string().uuid().optional() }).parse(input)
          .contactId,
      ),
    contactsCreate: (input: unknown) => {
      const parsed = z
        .object({ name: z.string().trim().min(1).max(120) })
        .parse(input);
      return createContact(db, userId, parsed.name).then((r) => ({ id: r.id }));
    },
    contactsSettle: (input: unknown) =>
      settleContact(db, userId, contactSettlementInput.parse(input)),
    contactsReverse: (input: unknown) =>
      reverseContactSettlement(db, userId, contactReversalInput.parse(input)),
    contactsMigrate: (input: unknown) =>
      migrateContactRecovery(db, userId, migrationInput.parse(input)),
    contactsOpening: (input: unknown) => {
      const parsed = z
        .object({
          contactId: z.string().uuid(),
          currency: currencyInput,
          amount: amountInput,
          direction: z.enum(["credit", "debt"]),
          reason: reasonInput,
        })
        .parse(input);
      return appendContactLedgerEntry(db, userId, {
        contactId: parsed.contactId,
        currency: parsed.currency,
        amount:
          parsed.direction === "debt" ? `-${parsed.amount}` : parsed.amount,
        description: parsed.reason,
      }).then((r) => ({ id: r.id }));
    },
    contactsReverseOpening: (input: unknown) => {
      const parsed = z
        .object({ id: z.string().uuid(), reason: reasonInput })
        .parse(input);
      return reverseContactOpening(db, userId, parsed.id, parsed.reason);
    },
  };
}
