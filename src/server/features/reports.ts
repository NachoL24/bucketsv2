import { personalCost, neutralFinancialSources } from "./personal-cost";
import { z } from "zod";
import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { dateOnly } from "@/features/movements/filters";
import { amountInput } from "@/features/shared/validation";
export const reportInput = z
  .object({
    start: dateOnly,
    end: dateOnly,
    fxRateUsdArs: amountInput.optional(),
  })
  .refine(
    (v) =>
      v.start <= v.end &&
      Date.parse(v.end) - Date.parse(v.start) <= 3660 * 86400000,
    "Elegí un período válido de hasta diez años.",
  );
const zero = () => new Decimal(0);

export async function financialReports(
  db: PrismaClient,
  userId: string,
  raw: z.input<typeof reportInput>,
) {
  const input = reportInput.parse(raw);
  return db.$transaction(
    async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { timezone: true },
      });
      const timezone = user.timezone;
      const endDate = new Date(`${input.end}T12:00:00Z`);
      endDate.setUTCDate(endDate.getUTCDate() + 1);
      const endExclusive = fromZonedTime(
        `${endDate.toISOString().slice(0, 10)}T00:00:00`,
        timezone,
      );
      const start = fromZonedTime(`${input.start}T00:00:00`, timezone);
      const [movements, accounts, buckets] = await Promise.all([
        tx.movement.findMany({
          where: { userId, occurredAt: { lt: endExclusive } },
          include: { bucket: { select: { currency: true, name: true } } },
          orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
        }),
        tx.account.findMany({
          where: { userId },
          select: { id: true, type: true, currency: true },
        }),
        tx.bucket.findMany({
          where: { userId, paymentForAccounts: { none: {} } },
          select: { id: true, name: true, currency: true, monthlyTarget: true },
        }),
      ]);
      const months: string[] = [];
      const month = new Date(`${input.start.slice(0, 7)}-01T12:00:00Z`);
      while (month.toISOString().slice(0, 7) <= input.end.slice(0, 7)) {
        months.push(month.toISOString().slice(0, 7));
        month.setUTCMonth(month.getUTCMonth() + 1);
      }
      const monthly = new Map<
        string,
        {
          month: string;
          currency: "ARS" | "USD";
          income: Decimal;
          expenses: Decimal;
        }
      >(
        months.flatMap((month) =>
          (["ARS", "USD"] as const).map((currency) => [
            `${month}|${currency}`,
            { month, currency, income: zero(), expenses: zero() },
          ]),
        ),
      );
      const categories = new Map<
        string,
        {
          bucketId: string | null;
          name: string;
          currency: string;
          amount: Decimal;
        }
      >();
      const trends = new Map<string, Decimal>();
      for (const m of movements) {
        if (m.occurredAt < start || neutralFinancialSources.has(m.source))
          continue;
        const month = formatInTimeZone(m.occurredAt, timezone, "yyyy-MM");
        const incomeCurrency = m.currencyTo;
        if (m.type === "income" && incomeCurrency) {
          const group = monthly.get(`${month}|${incomeCurrency}`);
          if (group)
            group.income = group.income.plus(m.amountTo?.toString() ?? "0");
        }
        const cost = personalCost(m);
        if (!cost) continue;
        const { currency, amount } = cost;
        const group = monthly.get(`${month}|${currency}`);
        if (group) group.expenses = group.expenses.plus(amount);
        const key = `${m.bucketId ?? "uncategorized"}|${currency}`;
        const category = categories.get(key) ?? {
          bucketId: m.bucketId,
          name: m.bucket?.name ?? "Sin categoría",
          currency,
          amount: zero(),
        };
        category.amount = category.amount.plus(amount);
        categories.set(key, category);
        trends.set(
          `${key}|${month}`,
          (trends.get(`${key}|${month}`) ?? zero()).plus(amount),
        );
      }
      // Replay canonical account legs once, in chronological order. Budget funding
      // has no account legs; transfers/exchanges change holdings but never income/expense.
      const balances = new Map<string, Decimal>();
      let cursor = 0;
      const worth = months.map((month) => {
        const next = new Date(`${month}-01T12:00:00Z`);
        next.setUTCMonth(next.getUTCMonth() + 1);
        const bound = fromZonedTime(
          `${next.toISOString().slice(0, 10)}T00:00:00`,
          timezone,
        );
        while (
          cursor < movements.length &&
          movements[cursor].occurredAt < bound
        ) {
          const m = movements[cursor++];
          if (m.accountFromId)
            balances.set(
              m.accountFromId,
              (balances.get(m.accountFromId) ?? zero()).minus(
                m.amountFrom?.toString() ?? "0",
              ),
            );
          if (m.accountToId)
            balances.set(
              m.accountToId,
              (balances.get(m.accountToId) ?? zero()).plus(
                new Decimal(m.amountTo?.toString() ?? "0").times(
                  m.type === "credit_payment" ? -1 : 1,
                ),
              ),
            );
        }
        const byCurrency = (["ARS", "USD"] as const).map((currency) => ({
          currency,
          amount: accounts
            .filter((a) => a.currency === currency)
            .reduce(
              (sum, a) =>
                sum.plus(
                  (balances.get(a.id) ?? zero()).times(
                    a.type === "credit_card" ? -1 : 1,
                  ),
                ),
              zero(),
            )
            .toString(),
        }));
        const ars = byCurrency[0].amount,
          usd = byCurrency[1].amount;
        return {
          month,
          byCurrency,
          convertedArs: input.fxRateUsdArs
            ? new Decimal(ars)
                .plus(new Decimal(usd).times(input.fxRateUsdArs))
                .toString()
            : null,
          convertedUsd: input.fxRateUsdArs
            ? new Decimal(usd)
                .plus(new Decimal(ars).div(input.fxRateUsdArs))
                .toDecimalPlaces(4)
                .toString()
            : null,
        };
      });
      const bucketTrends = buckets
        .flatMap((b) =>
          (["ARS", "USD"] as const).map((currency) => {
            const values = months.map(
              (month) => trends.get(`${b.id}|${currency}|${month}`) ?? zero(),
            );
            return {
              bucketId: b.id,
              name: b.name,
              currency,
              target:
                b.currency === currency
                  ? (b.monthlyTarget?.toString() ?? null)
                  : null,
              points: months.map((month, i) => ({
                month,
                actual: values[i].toString(),
                movingAverage: values
                  .slice(Math.max(0, i - 2), i + 1)
                  .reduce((sum, amount) => sum.plus(amount), zero())
                  .div(Math.min(i + 1, 3))
                  .toDecimalPlaces(4)
                  .toString(),
              })),
            };
          }),
        )
        .filter(
          (row) =>
            row.target !== null ||
            row.points.some((p) => !new Decimal(p.actual).isZero()),
        );
      return {
        start: input.start,
        end: input.end,
        timezone,
        fxRateUsdArs: input.fxRateUsdArs ?? null,
        methodology:
          "Ingresos y gasto propio nominal: incluye pérdidas por cancelaciones sin cobro; excluye transferencias, cambios, otros ajustes, cobros y pagos de cuenta corriente. Patrimonio: cuentas (incluidas archivadas) menos deuda de tarjetas; no incluye saldos con contactos. Conversión opcional: tasa fija explícita para todos los meses, no cotización histórica. Metas: objetivo actual del bucket, sólo comparable en su moneda. Promedio móvil: hasta tres meses visibles.",
        totals: (["ARS", "USD"] as const).map((currency) => {
          const rows = [...monthly.values()].filter(
            (r) => r.currency === currency,
          );
          const income = rows.reduce((sum, r) => sum.plus(r.income), zero());
          const expenses = rows.reduce(
            (sum, r) => sum.plus(r.expenses),
            zero(),
          );
          return {
            currency,
            income: income.toString(),
            expenses: expenses.toString(),
            net: income.minus(expenses).toString(),
          };
        }),
        monthly: [...monthly.values()].map((r) => ({
          month: r.month,
          currency: r.currency,
          income: r.income.toString(),
          expenses: r.expenses.toString(),
          net: r.income.minus(r.expenses).toString(),
        })),
        categories: [...categories.values()].map((row) => ({
          ...row,
          amount: row.amount.toString(),
        })),
        worth,
        bucketTrends,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
