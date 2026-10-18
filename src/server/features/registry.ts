import { getDashboardPreferences, saveDashboardPreferences } from "./dashboard";
import { financialReports, reportInput } from "./reports";
import { contactWorkspace, settleContact, contactSettlementInput, reverseContactSettlement, contactReversalInput, migrateContactRecovery, migrationInput, reverseContactOpening } from "./contact-settlements";
import { createContact, appendContactLedgerEntry } from "@/server/services/contacts";
import { amountInput, currencyInput, reasonInput } from "@/features/shared/validation";
import { z } from "zod";
import { createInput } from "@/server/trpc/routers/movement";
import { saveRule, ruleInput, listRules, previewRules, correctClassification, correctionInput } from "./rules";
import { createSeries, createSeriesInput, listSeries, confirmInstallment, confirmInstallmentInput, changeInstallmentDate, changeInstallmentInput, changeSeries, changeSeriesInput } from "./installments";
import type { PrismaClient } from "@prisma/client";
import { exportMovements, searchMovements } from "./history";
import { historyFilters } from "@/features/movements/filters";
export function featureHandlers(db: PrismaClient, userId: string) {
  return {
    dashboardGet: (_input: unknown) => getDashboardPreferences(db, userId),
    dashboardSave: (input: unknown) => saveDashboardPreferences(db, userId, input),
    reports: (input: unknown) => financialReports(db, userId, reportInput.parse(input)),
    contactsWorkspace: (input: unknown) => contactWorkspace(db, userId, z.object({ contactId: z.string().uuid().optional() }).parse(input).contactId),
    contactsCreate: (input: unknown) => { const parsed = z.object({ name: z.string().trim().min(1).max(120) }).parse(input); return createContact(db, userId, parsed.name).then((r) => ({ id: r.id })); },
    contactsSettle: (input: unknown) => settleContact(db, userId, contactSettlementInput.parse(input)),
    contactsReverse: (input: unknown) => reverseContactSettlement(db, userId, contactReversalInput.parse(input)),
    contactsMigrate: (input: unknown) => migrateContactRecovery(db, userId, migrationInput.parse(input)),
    contactsOpening: (input: unknown) => { const parsed = z.object({ contactId: z.string().uuid(), currency: currencyInput, amount: amountInput, direction: z.enum(["credit", "debt"]), reason: reasonInput }).parse(input); return appendContactLedgerEntry(db, userId, { contactId: parsed.contactId, currency: parsed.currency, amount: parsed.direction === "debt" ? `-${parsed.amount}` : parsed.amount, description: parsed.reason }).then((r) => ({ id: r.id })); },
    contactsReverseOpening: (input: unknown) => { const parsed = z.object({ id: z.string().uuid(), reason: reasonInput }).parse(input); return reverseContactOpening(db, userId, parsed.id, parsed.reason); },
    rulesAudit: async (input: unknown) => {
      const parsed = z.object({ movementId: z.string().uuid().optional() }).parse(input);
      if (!parsed.movementId) return [];
      const rows = await db.movementRuleAudit.findMany({ where: { userId, movementId: parsed.movementId }, orderBy: { createdAt: "asc" }, include: { rule: { select: { name: true } } } });
      return rows.map((r) => ({ id: r.id, reason: r.reason, name: r.rule?.name ?? "Corrección manual", before: r.before, after: r.after, createdAt: r.createdAt.toISOString() }));
    },
    rulesList: (_input: unknown) => listRules(db, userId),
    rulesSave: (input: unknown) => saveRule(db, userId, ruleInput.parse(input)),
    rulesPreview: (input: unknown) => { const parsed = createInput.parse(input); return previewRules(db, userId, parsed, parsed.origin ?? "web"); },
    rulesCorrect: (input: unknown) => correctClassification(db, userId, correctionInput.parse(input)),
    featureOptions: async (_input: unknown) => ({
      contacts: await db.contact.findMany({ where: { userId, archivedAt: null }, select: { id: true, name: true } }),
      accounts: await db.account.findMany({ where: { userId, archivedAt: null }, select: { id: true, name: true, type: true, currency: true } }),
      buckets: await db.bucket.findMany({ where: { userId, archivedAt: null, paymentForAccounts: { none: {} } }, select: { id: true, name: true, currency: true } }),
    }),
    installmentList: (_input: unknown) => listSeries(db, userId),
    installmentCreate: (input: unknown) => createSeries(db, userId, createSeriesInput.parse(input)),
    installmentConfirm: (input: unknown) => confirmInstallment(db, userId, confirmInstallmentInput.parse(input)),
    installmentDate: (input: unknown) => changeInstallmentDate(db, userId, changeInstallmentInput.parse(input)),
    installmentChange: (input: unknown) => changeSeries(db, userId, changeSeriesInput.parse(input)),
    history: (input: unknown) => searchMovements(db, userId, historyFilters.parse(input)),
    historyExport: (input: unknown) => exportMovements(db, userId, historyFilters.parse(input)),
  };
}
export type FeatureHandlers = ReturnType<typeof featureHandlers>;
