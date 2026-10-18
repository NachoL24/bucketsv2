import { financialReports, reportInput } from "./reports";
import type { PrismaClient } from "@prisma/client";
export function reportsHandlers(db: PrismaClient, userId: string) {
  return {
    reports: (input: unknown) =>
      financialReports(db, userId, reportInput.parse(input)),
  };
}
