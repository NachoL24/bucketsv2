import { notificationHandlers } from "./notifications-handlers";
import type { PrismaClient } from "@prisma/client";
import { dashboardHandlers } from "./dashboard-handlers";
import { reportsHandlers } from "./reports-handlers";
import { contactsHandlers } from "./contacts-handlers";
import { rulesHandlers } from "./rules-handlers";
import { optionsHandlers } from "./options-handlers";
import { installmentsHandlers } from "./installments-handlers";
import { historyHandlers } from "./history-handlers";
import { movementHandlers } from "./movements-handlers";
import { accountBucketDetailsHandlers } from "./account-bucket-details-handlers";
import { accountHandlers } from "./account-handlers";
import { bucketHandlers } from "./bucket-handlers";
import { recurringRecoveryHandlers } from "./recurring-recovery-handlers";
import { userHandlers } from "./user-handlers";
export function featureHandlers(db: PrismaClient, userId: string) {
  return {
    ...notificationHandlers(db, userId),
    ...dashboardHandlers(db, userId),
    ...reportsHandlers(db, userId),
    ...contactsHandlers(db, userId),
    ...rulesHandlers(db, userId),
    ...optionsHandlers(db, userId),
    ...installmentsHandlers(db, userId),
    ...historyHandlers(db, userId),
    ...movementHandlers(db, userId),
    ...accountBucketDetailsHandlers(db, userId),
    ...accountHandlers(db, userId),
    ...bucketHandlers(db, userId),
    ...recurringRecoveryHandlers(db, userId),
    ...userHandlers(db, userId),
  };
}
export type FeatureHandlers = ReturnType<typeof featureHandlers>;
