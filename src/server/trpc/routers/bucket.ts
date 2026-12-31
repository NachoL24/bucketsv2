import { fundBucket, reassignBucket, withdrawBucket } from "@/server/services/bucket-funding";
import { TRPCError } from "@trpc/server";

import { convertReservation } from "@/server/services/reservations";
import { convertPaymentSlice, paymentReleaseForeignSlice, paymentWithdrawExcess, paymentCover } from "@/server/services/payment-bucket";
import { getDashboardBucketDetail } from "@/server/services/dashboard-overview";
import { dashboardBudgetFundInput, dashboardBudgetReleaseInput, fundDashboardBucket, releaseDashboardBucket } from "@/server/mcp/spendable-budget";
import { previewPaymentRelease, releasePaymentReserve } from "@/server/services/payment-reserve-release";
import { protectedProcedure, router } from "../trpc";

import {
  bucketArchiveInput,
  bucketConvertInput,
  bucketConvertPaymentSliceInput,
  bucketCreateInput,
  bucketDetailInput,
  bucketFundInput,
  bucketPaymentCoverInput,
  bucketPaymentReleasePreviewInput,
  bucketPaymentReleaseInput,
  bucketPaymentReleaseForeignSliceInput,
  bucketPaymentWithdrawExcessInput,
  bucketReassignInput,
  bucketUpdateInput,
  bucketWithdrawInput,
} from "@/server/features/bucket-contracts";

export const bucketRouter = router({
  previewPaymentRelease: protectedProcedure.input(bucketPaymentReleasePreviewInput)
    .query(({ ctx, input }) => previewPaymentRelease(ctx.db, ctx.session.user.id, input)),
  releasePaymentReserve: protectedProcedure.input(bucketPaymentReleaseInput)
    .mutation(({ ctx, input }) => releasePaymentReserve(ctx.db, ctx.session.user.id, input)),
  create: protectedProcedure
    .input(bucketCreateInput)
    .mutation(async ({ ctx, input }) => {
      return ctx.db.bucket.create({
        data: {
          userId: ctx.session.user.id,
          name: input.name,
          currency: input.currency,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline: input.goalDeadline ? new Date(input.goalDeadline) : null,
          icon: input.icon,
          color: input.color,
        },
      });
    }),

  update: protectedProcedure
    .input(bucketUpdateInput)
    .mutation(async ({ ctx, input }) => {
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: {
          name: input.name,
          monthlyTarget: input.monthlyTarget,
          goalTarget: input.goalTarget,
          goalDeadline:
            input.goalDeadline === undefined
              ? undefined
              : input.goalDeadline === null
                ? null
                : new Date(input.goalDeadline),
          icon: input.icon,
          color: input.color,
        },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return ctx.db.bucket.findFirstOrThrow({ where: { id: input.id, userId: ctx.session.user.id } });
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.bucket.findMany({
      where: { userId: ctx.session.user.id, archivedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }),

  releaseBudget: protectedProcedure.input(dashboardBudgetReleaseInput).mutation(({ ctx, input }) => releaseDashboardBucket(ctx.db, ctx.session.user.id, input)),
  fundBudget: protectedProcedure.input(dashboardBudgetFundInput).mutation(({ ctx, input }) => fundDashboardBucket(ctx.db, ctx.session.user.id, input)),
  fund: protectedProcedure.input(bucketFundInput).mutation(({ ctx, input }) => fundBucket(ctx.db, ctx.session.user.id, input)),
  reassign: protectedProcedure.input(bucketReassignInput).mutation(({ ctx, input }) => reassignBucket(ctx.db, ctx.session.user.id, input)),
  withdraw: protectedProcedure.input(bucketWithdrawInput).mutation(({ ctx, input }) => withdrawBucket(ctx.db, ctx.session.user.id, input)),
  detail: protectedProcedure.input(bucketDetailInput).query(({ ctx, input }) => getDashboardBucketDetail(ctx.db, ctx.session.user.id, input.id)),

  // Convertir una reserva: registra el exchange real y re-apunta el período
  // bajando la fila de origen y subiendo la fila firme en la moneda del sobre.
  convert: protectedProcedure
    .input(bucketConvertInput)
    .mutation(({ ctx, input }) => convertReservation(ctx.db, ctx.session.user.id, input)),

  // Convertir un slice del bucket de pago (exchange marcado, derivado).
  // Transforma la reserva en moneda de origen en firme en la moneda del sobre.
  // Borrar el movimiento restaura el slice automáticamente.
  convertPaymentSlice: protectedProcedure
    .input(bucketConvertPaymentSliceInput)
    .mutation(({ ctx, input }) => convertPaymentSlice(ctx.db, ctx.session.user.id, input)),

  // Libera una reserva extranjera solo si el firme ya cubre toda la deuda.
  // Vuelve a Para asignar en la moneda de origen sin cambiar saldos de cuentas.
  paymentReleaseForeignSlice: protectedProcedure
    .input(bucketPaymentReleaseForeignSliceInput)
    .mutation(({ ctx, input }) => paymentReleaseForeignSlice(ctx.db, ctx.session.user.id, input)),

  // Sacar excedente del bucket de pago: baja el firme y "Para asignar" sube por derivación.
  // Solo lo que sobra sobre la deuda: tope firme − deuda.
  paymentWithdrawExcess: protectedProcedure
    .input(bucketPaymentWithdrawExcessInput)
    .mutation(({ ctx, input }) => paymentWithdrawExcess(ctx.db, ctx.session.user.id, input)),

  // Cubrir faltante del bucket de pago: bucket_transfer hacia el bucket de pago.
  // Desde otro sobre (fromBucketId) o desde Para asignar (sin fromBucketId).
  // Tope: deuda − firme.
  paymentCover: protectedProcedure
    .input(bucketPaymentCoverInput)
    .mutation(({ ctx, input }) => paymentCover(ctx.db, ctx.session.user.id, input)),

  archive: protectedProcedure
    .input(bucketArchiveInput)
    .mutation(async ({ ctx, input }) => {
      // Un bucket reserve de pago se archiva CON su tarjeta, no suelto.
      const card = await ctx.db.account.findFirst({
        where: { userId: ctx.session.user.id, paymentBucketId: input.id },
      });
      if (card) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Este bucket es la reserva de pago de una tarjeta; se archiva con la tarjeta.",
        });
      }
      const res = await ctx.db.bucket.updateMany({
        where: { id: input.id, userId: ctx.session.user.id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (res.count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
      }
      return { id: input.id };
    }),
});
