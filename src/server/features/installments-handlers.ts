import {
  createSeries,
  createSeriesInput,
  listSeries,
  confirmInstallment,
  confirmInstallmentInput,
  changeInstallmentDate,
  changeInstallmentInput,
  changeSeries,
  changeSeriesInput,
} from "./installments";
import type { PrismaClient } from "@prisma/client";
import { convertExpenseToInstallments, convertExpenseInput } from "./installment-conversion";
export function installmentsHandlers(db: PrismaClient, userId: string) {
  return {
    installmentList: () => listSeries(db, userId),
    installmentConvert: (input: unknown) =>
      convertExpenseToInstallments(db, userId, convertExpenseInput.parse(input)),
    installmentCreate: (input: unknown) =>
      createSeries(db, userId, createSeriesInput.parse(input)),
    installmentConfirm: (input: unknown) =>
      confirmInstallment(db, userId, confirmInstallmentInput.parse(input)),
    installmentDate: (input: unknown) =>
      changeInstallmentDate(db, userId, changeInstallmentInput.parse(input)),
    installmentChange: (input: unknown) =>
      changeSeries(db, userId, changeSeriesInput.parse(input)),
  };
}
