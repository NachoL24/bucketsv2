import type { Prisma } from "@prisma/client";
import { toZonedTime, format } from "date-fns-tz";

export const DEFAULT_BUCKET_TIME_ZONE = "America/Argentina/Buenos_Aires";

export function bucketPeriodKey(instant: Date | string, timeZone: string): string {
  return format(toZonedTime(new Date(instant), timeZone), "yyyy-MM-01");
}

// Store a local calendar month as a DATE, represented by midnight UTC.
export function currentPeriodStart(now: Date = new Date(), timeZone = DEFAULT_BUCKET_TIME_ZONE): Date {
  return new Date(`${bucketPeriodKey(now, timeZone)}T00:00:00.000Z`);
}

export async function currentPeriodStartForUser(
  db: Pick<Prisma.TransactionClient, "user">, userId: string, now = new Date(),
): Promise<Date> {
  const { timezone } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
  return currentPeriodStart(now, timezone);
}
