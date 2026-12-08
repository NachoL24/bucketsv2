import { withBudgetLock } from "./budget-lock";
import { TRPCError } from "@trpc/server";
import type { PrismaClient, Currency } from "@prisma/client";
import { money } from "@/lib/money";
import { currentPeriodStartForUser } from "@/server/services/buckets";
import { bucketSlicesFor } from "./bucket-queries";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

interface ConvertInput {
  bucketId: string;
  sourceCurrency: Currency;
  amount: string;
  rate: string;
  fromAccountId: string;
  toAccountId: string;
}

// Convierte parte (o todo) de una reserva: exchange real + re-source del período.
// El amount está en la moneda de ORIGEN (sourceCurrency). El rate es unidades del
// sobre por unidad de origen. Crea un exchange y ajusta las filas del período:
//   - baja la fila de reserva (sourceCurrency) en amount
//   - sube la fila firme (moneda del sobre) en amount × rate
export async function convertReservation(db: PrismaClient, userId: string, input: ConvertInput) {
  return withBudgetLock(db, userId, async (tx) => {
    const bucket = await tx.bucket.findFirst({ where: { id: input.bucketId, userId, archivedAt: null } });
    if (!bucket) throw new TRPCError({ code: "NOT_FOUND", message: "Bucket no encontrado." });
    if (input.sourceCurrency === bucket.currency) badRequest("No hay reserva en otra moneda para convertir.");

    const occurredAt = new Date();
    const periodStart = await currentPeriodStartForUser(tx, userId, occurredAt);
    const reserve = await tx.bucketPeriod.findUnique({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
    });
    const reserved = money(reserve?.allocated.toString() ?? "0");
    const amount = money(input.amount);
    if (amount.lte(0)) badRequest("El monto a convertir debe ser mayor a 0.");
    const current = await bucketSlicesFor(tx, bucket.id, userId);
    const stillBacked = current.reserves[input.sourceCurrency] ?? money(0);
    if (amount.gt(reserved) || amount.gt(stillBacked)) {
      badRequest("No podés convertir más de lo reservado en esa moneda.");
    }

    const from = await tx.account.findFirst({ where: { id: input.fromAccountId, userId, archivedAt: null } });
    const to = await tx.account.findFirst({ where: { id: input.toAccountId, userId, archivedAt: null } });
    if (!from || !to) throw new TRPCError({ code: "NOT_FOUND", message: "Cuenta no encontrada." });
    if (from.currency !== input.sourceCurrency) badRequest("La cuenta de origen debe ser de la moneda de la reserva.");
    if (to.currency !== bucket.currency) badRequest("La cuenta de destino debe ser de la moneda del sobre.");

    const toAmount = amount.times(money(input.rate));

    // Exchange real: sale de la cuenta origen, entra a la cuenta destino.
    await tx.movement.create({
      data: {
        userId,
        type: "exchange",
        occurredAt,
        accountFromId: from.id,
        accountToId: to.id,
        amountFrom: amount.toString(),
        amountTo: toAmount.toString(),
        currencyFrom: from.currency,
        currencyTo: to.currency,
        fxRate: money(input.rate).toString(),
      },
    });

    // Re-source del período: baja la reserva (sourceCurrency) en amount.
    await tx.bucketPeriod.update({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: input.sourceCurrency } },
      data: { allocated: reserved.minus(amount).toString() },
    });

    // Sube la fila firme (moneda del sobre) en amount × rate.
    const firme = await tx.bucketPeriod.findUnique({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: bucket.currency } },
    });
    const firmeNext = money(firme?.allocated.toString() ?? "0").plus(toAmount).toString();
    await tx.bucketPeriod.upsert({
      where: { bucketId_periodStart_sourceCurrency: { bucketId: bucket.id, periodStart, sourceCurrency: bucket.currency } },
      create: { bucketId: bucket.id, periodStart, allocated: toAmount.toString(), sourceCurrency: bucket.currency, indicativeRate: null },
      update: { allocated: firmeNext },
    });

    return { ok: true };
  });
}
