import { fundBucket, reassignBucket, withdrawBucket } from "@/server/services/bucket-funding";
import { fundDashboardBucket, releaseDashboardBucket } from "@/server/mcp/spendable-budget";
import type { PrismaClient } from "@prisma/client";
import { previewPaymentRelease, releasePaymentReserve } from "@/server/services/payment-reserve-release";
import { TRPCError } from "@trpc/server";
import { convertReservation } from "@/server/services/reservations";
import {
  convertPaymentSlice,
  paymentCover,
  paymentReleaseForeignSlice,
  paymentWithdrawExcess,
} from "@/server/services/payment-bucket";
import {
  bucketArchiveInput,
  bucketConvertInput,
  bucketConvertPaymentSliceInput,
  bucketCreateInput,
  bucketPaymentCoverInput,
  bucketPaymentReleaseForeignSliceInput,
  bucketPaymentWithdrawExcessInput,
  bucketUpdateInput,
} from "./bucket-contracts";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

export function bucketHandlers(db: PrismaClient, userId: string) {
  return {
    bucketPreviewPaymentRelease: (input: unknown) => previewPaymentRelease(db, userId, input),
    bucketReleasePaymentReserve: (input: unknown) => releasePaymentReserve(db, userId, input),
    bucketCreate: async (input: unknown) => {
      const parsed = bucketCreateInput.parse(input);
      return db.bucket.create({
        data: {
          userId,
          name: parsed.name,
          currency: parsed.currency,
          monthlyTarget: parsed.monthlyTarget,
          goalTarget: parsed.goalTarget,
          goalDeadline: parsed.goalDeadline ? new Date(parsed.goalDeadline) : null,
          icon: parsed.icon,
          color: parsed.color,
        },
      });
    },

    bucketUpdate: async (input: unknown) => {
      const parsed = bucketUpdateInput.parse(input);
      const result = await db.bucket.updateMany({
        where: { id: parsed.id, userId },
        data: {
          name: parsed.name,
          monthlyTarget: parsed.monthlyTarget,
          goalTarget: parsed.goalTarget,
          goalDeadline:
            parsed.goalDeadline === undefined
              ? undefined
              : parsed.goalDeadline === null
                ? null
                : new Date(parsed.goalDeadline),
          icon: parsed.icon,
          color: parsed.color,
        },
      });
      if (result.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return db.bucket.findFirstOrThrow({ where: { id: parsed.id, userId } });
    },

    bucketReleaseBudget: (input: unknown) => releaseDashboardBucket(db, userId, input),
    bucketFundBudget: (input: unknown) => fundDashboardBucket(db, userId, input),
    bucketFund: (input: unknown) => fundBucket(db, userId, input),
    bucketReassign: (input: unknown) => reassignBucket(db, userId, input),
    bucketWithdraw: (input: unknown) => withdrawBucket(db, userId, input),

    bucketConvert: (input: unknown) => convertReservation(db, userId, bucketConvertInput.parse(input)),
    bucketConvertPaymentSlice: (input: unknown) =>
      convertPaymentSlice(db, userId, bucketConvertPaymentSliceInput.parse(input)),
    bucketPaymentReleaseForeignSlice: (input: unknown) =>
      paymentReleaseForeignSlice(db, userId, bucketPaymentReleaseForeignSliceInput.parse(input)),
    bucketPaymentWithdrawExcess: (input: unknown) =>
      paymentWithdrawExcess(db, userId, bucketPaymentWithdrawExcessInput.parse(input)),
    bucketPaymentCover: (input: unknown) => paymentCover(db, userId, bucketPaymentCoverInput.parse(input)),

    bucketArchive: async (input: unknown) => {
      const { id } = bucketArchiveInput.parse(input);
      const card = await db.account.findFirst({ where: { userId, paymentBucketId: id } });
      if (card) {
        badRequest("Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.");
      }
      const result = await db.bucket.updateMany({
        where: { id, userId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (result.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return { id };
    },
  };
}
