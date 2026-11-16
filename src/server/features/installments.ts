import { z } from "zod";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { fromZonedTime } from "date-fns-tz";
import type { PrismaClient, Prisma } from "@prisma/client";
import { dateOnly } from "@/features/movements/filters";
import { amountInput, reasonInput } from "@/features/shared/validation";
import { createMovement } from "@/server/services/movements";
export const createSeriesInput = z
  .object({
    cardId: z.string().uuid(),
    bucketId: z.string().uuid(),
    description: reasonInput,
    total: amountInput,
    count: z.number().int().min(1).max(120),
    firstDueDate: dateOnly,
    firstNumber: z.number().int().min(1).default(1),
  })
  .refine(
    (v) => v.firstNumber <= v.count,
    "La primera cuota no puede superar el total.",
  );
export const confirmInstallmentInput = z.object({
  id: z.string().uuid(),
  existingMovementId: z.string().uuid().optional(),
  rate: amountInput.optional(),
  occurredAt: z.string().datetime().optional(),
});
export const changeInstallmentInput = z.object({
  id: z.string().uuid(),
  dueDate: dateOnly,
  reason: reasonInput,
});
export const changeSeriesInput = z.object({
  id: z.string().uuid(),
  reason: reasonInput,
  dueDate: dateOnly.optional(),
});
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
function monthlyDate(start: string, offset: number) {
  const [year, month, day] = start.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + offset, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first;
}
async function lock(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
}
export async function createSeries(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof createSeriesInput>,
) {
  const input = createSeriesInput.parse(raw);
  return db.$transaction(async (tx) => {
    await lock(tx, userId);
    const card = await tx.account.findFirst({
      where: {
        id: input.cardId,
        userId,
        type: "credit_card",
        archivedAt: null,
      },
    });
    const bucket = await tx.bucket.findFirst({
      where: {
        id: input.bucketId,
        userId,
        archivedAt: null,
        paymentForAccounts: { none: {} },
      },
    });
    if (!card || !bucket) return bad("Elegí una tarjeta y categoría propias.");
    const part = new Decimal(input.total)
      .div(input.count)
      .toDecimalPlaces(4, Decimal.ROUND_DOWN);
    if (part.isZero())
      return bad(
        "El importe no alcanza para dividirlo en esa cantidad de cuotas.",
      );
    const series = await tx.installmentSeries.create({
      data: {
        userId,
        cardId: card.id,
        bucketId: bucket.id,
        currency: card.currency,
        description: input.description,
        total: input.total,
        count: input.count,
        firstNumber: input.firstNumber,
      },
    });
    await tx.installment.createMany({
      data: Array.from(
        { length: input.count - input.firstNumber + 1 },
        (_, index) => {
          const i = index + input.firstNumber - 1;
          return {
            seriesId: series.id,
            userId,
            number: i + 1,
            amount:
              i + 1 === input.count
                ? new Decimal(input.total)
                    .minus(part.times(input.count - 1))
                    .toString()
                : part.toString(),
            dueDate: monthlyDate(input.firstDueDate, index),
          };
        },
      ),
    });
    await tx.installmentEvent.create({
      data: { seriesId: series.id, kind: "created", detail: input },
    });
    return { id: series.id };
  });
}
export async function listSeries(db: PrismaClient, userId: string) {
  const series = await db.installmentSeries.findMany({
    where: { userId },
    include: {
      card: { select: { name: true } },
      bucket: { select: { name: true } },
      items: { orderBy: { number: "asc" } },
      events: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
  const projection = new Map<string, Decimal>();
  const rows = series.map((row) => {
    for (const item of row.items)
      if (item.status === "planned") {
        const key = `${item.dueDate.toISOString().slice(0, 7)}|${row.currency}`;
        projection.set(
          key,
          (projection.get(key) ?? new Decimal(0)).plus(item.amount.toString()),
        );
      }
    return {
      id: row.id,
      cardId: row.cardId,
      bucketId: row.bucketId,
      card: row.card.name,
      bucket: row.bucket.name,
      currency: row.currency,
      description: row.description,
      total: row.total.toString(),
      count: row.count,
      firstNumber: row.firstNumber,
      sourceMovementId: row.sourceMovementId,
      deferralMovementId: row.deferralMovementId,
      budgetPolicy: row.sourceMovementId ? "purchase_already_consumed" : "consume_on_confirmation",
      remaining: row.items
        .filter((item) => item.status === "planned")
        .reduce((sum, item) => sum.plus(item.amount.toString()), new Decimal(0))
        .toString(),
      items: row.items.map((item) => ({
        id: item.id,
        number: item.number,
        amount: item.amount.toString(),
        dueDate: item.dueDate.toISOString().slice(0, 10),
        status: item.status,
        movementId: item.movementId,
      })),
      events: row.events.map((event) => ({
        id: event.id,
        kind: event.kind,
        detail: event.detail,
        createdAt: event.createdAt.toISOString(),
      })),
    };
  });
  return {
    series: rows,
    projection: [...projection.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, total]) => ({
        month: key.split("|")[0],
        currency: key.split("|")[1],
        total: total.toString(),
      })),
  };
}
export async function confirmInstallment(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof confirmInstallmentInput>,
) {
  const input = confirmInstallmentInput.parse(raw);
  return db.$transaction(async (tx) => {
    await lock(tx, userId);
    const item = await tx.installment.findFirst({
      where: { id: input.id, userId },
      include: { series: true },
    });
    if (!item)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Cuota no encontrada.",
      });
    if (item.series.sourceMovementId) {
      if (input.existingMovementId || input.rate)
        return bad("Las cuotas convertidas sólo registran deuda; no admiten vincular gastos ni cotizaciones.");
      if (item.status === "confirmed") {
        const posted = await tx.movement.findUniqueOrThrow({ where: { id: item.movementId! } });
        if (input.occurredAt && posted.occurredAt.toISOString() !== new Date(input.occurredAt).toISOString())
          throw new TRPCError({ code: "CONFLICT", message: "La cuota ya fue confirmada con otra fecha." });
        return { movementId: posted.id };
      }
      if (item.status !== "planned") return bad("La cuota está cancelada.");
      const card = await tx.account.findFirst({ where: { id: item.series.cardId, userId, type: "credit_card", archivedAt: null } });
      if (!card) return bad("La tarjeta de la cuota no está disponible.");
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const posted = await tx.movement.create({ data: {
        userId, type: "adjustment", source: "installment_posting",
        accountToId: card.id, amountTo: item.amount, currencyTo: item.series.currency,
        occurredAt: input.occurredAt ? new Date(input.occurredAt)
          : fromZonedTime(`${item.dueDate.toISOString().slice(0, 10)}T00:00:00`, user.timezone),
        description: `${item.series.description} · cuota ${item.number}/${item.series.count}`,
      } });
      await tx.installment.update({ where: { id: item.id }, data: { status: "confirmed", movementId: posted.id } });
      await tx.installmentEvent.create({ data: {
        seriesId: item.seriesId, kind: "confirmed", detail: {
          actorUserId: userId, number: item.number, movementId: posted.id,
          sourceMovementId: item.series.sourceMovementId, amount: item.amount.toString(),
          occurredAt: posted.occurredAt.toISOString(), budgetConsumed: "0", recoveryCreated: false,
        },
      } });
      return { movementId: posted.id };
    }
    if (item.status === "confirmed") return { movementId: item.movementId! };
    if (item.status !== "planned") return bad("La cuota está cancelada.");
    const movement = input.existingMovementId
      ? await tx.movement.findFirst({
          where: { id: input.existingMovementId, userId },
        })
      : await createMovement(
          tx,
          userId,
          {
            type: "credit_expense",
            ruleMode: "bypass",
            accountToId: item.series.cardId,
            bucketId: item.series.bucketId,
            amountTo: item.amount.toString(),
            clientMutationId: item.id,
            rate: input.rate,
            description: `${item.series.description} · cuota ${item.number}/${item.series.count}`,
            occurredAt: input.occurredAt ?? new Date().toISOString(),
          },
          { source: "installments" },
        );
    if (
      !movement ||
      movement.type !== "credit_expense" ||
      movement.accountToId !== item.series.cardId ||
      movement.bucketId !== item.series.bucketId ||
      movement.currencyTo !== item.series.currency ||
      !movement.amountTo?.equals(item.amount)
    )
      return bad(
        "El movimiento no coincide con la tarjeta, categoría e importe de la cuota.",
      );
    const assigned = await tx.installment.findUnique({
      where: { movementId: movement.id },
    });
    if (assigned && assigned.id !== item.id)
      return bad("Ese movimiento ya pertenece a otra cuota.");
    await tx.installment.update({
      where: { id: item.id },
      data: { status: "confirmed", movementId: movement.id },
    });
    await tx.installmentEvent.create({
      data: {
        seriesId: item.seriesId,
        kind: "confirmed",
        detail: {
          number: item.number,
          movementId: movement.id,
          linked: Boolean(input.existingMovementId),
        },
      },
    });
    return { movementId: movement.id };
  });
}
export async function changeInstallmentDate(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof changeInstallmentInput>,
) {
  const input = changeInstallmentInput.parse(raw);
  return db.$transaction(async (tx) => {
    await lock(tx, userId);
    const item = await tx.installment.findFirst({
      where: { id: input.id, userId },
    });
    if (!item || item.status !== "planned")
      return bad("Sólo podés cambiar la fecha de una cuota proyectada.");
    await tx.installment.update({
      where: { id: item.id },
      data: { dueDate: new Date(`${input.dueDate}T00:00:00Z`) },
    });
    await tx.installmentEvent.create({
      data: {
        seriesId: item.seriesId,
        kind: "date_changed",
        detail: {
          id: item.id,
          before: item.dueDate.toISOString().slice(0, 10),
          after: input.dueDate,
          reason: input.reason,
        },
      },
    });
    return { id: item.id };
  });
}
export async function changeSeries(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof changeSeriesInput>,
) {
  const input = changeSeriesInput.parse(raw);
  return db.$transaction(async (tx) => {
    await lock(tx, userId);
    const series = await tx.installmentSeries.findFirst({
      where: { id: input.id, userId },
      include: { items: { where: { status: "planned" } } },
    });
    if (!series)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Serie no encontrada.",
      });
    if (series.sourceMovementId && !input.dueDate)
      return bad("Una compra convertida no puede cancelarse sin una reversión contable; podés cambiar sus fechas.");
    await tx.installment.updateMany({
      where: { seriesId: series.id, status: "planned" },
      data: input.dueDate
        ? { dueDate: new Date(`${input.dueDate}T00:00:00Z`) }
        : { status: "cancelled" },
    });
    await tx.installmentEvent.create({
      data: {
        seriesId: series.id,
        kind: input.dueDate ? "accelerated" : "cancelled",
        detail: {
          reason: input.reason,
          dueDate: input.dueDate ?? null,
          before: series.items.map((item) => ({
            id: item.id,
            dueDate: item.dueDate.toISOString().slice(0, 10),
          })),
        },
      },
    });
    return { id: series.id };
  });
}
