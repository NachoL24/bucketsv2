import { createSeries, createSeriesInput, listSeries, confirmInstallment, confirmInstallmentInput, changeInstallmentDate, changeInstallmentInput, changeSeries, changeSeriesInput } from "./installments";
import type { PrismaClient } from "@prisma/client";
import { exportMovements, searchMovements } from "./history";
import { historyFilters } from "@/features/movements/filters";
export function featureHandlers(db: PrismaClient, userId: string) {
  return {
    featureOptions: async (_input: unknown) => ({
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
