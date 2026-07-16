import { fromZonedTime } from "date-fns-tz";

const REMINDER_HOUR = 9;

export type RecurrentSchedule =
  | { frequency: "monthly"; dayOfMonth: number }
  | { frequency: "weekly"; dayOfWeek: number };

type LocalDate = { year: number; month: number; day: number; dayOfWeek: number };

/** Returns the next local 09:00 reminder, including today only before 09:00. */
export function computeNextRun(rule: RecurrentSchedule, fromUtc: Date, userTz: string): Date {
  validateRule(rule);
  const due = nextDueDate(rule, localDate(fromUtc, userTz));
  const nextRun = reminderTime(due, userTz);
  return nextRun > fromUtc ? nextRun : reminderTime(nextDueDate(rule, addDays(due, 1)), userTz);
}

function validateRule(rule: RecurrentSchedule) {
  const day = rule.frequency === "monthly" ? rule.dayOfMonth : rule.dayOfWeek;
  const max = rule.frequency === "monthly" ? 31 : 6;
  if (!Number.isInteger(day) || day < (rule.frequency === "monthly" ? 1 : 0) || day > max) {
    throw new Error(`Día inválido para frecuencia ${rule.frequency}`);
  }
}

function localDate(date: Date, timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const dayOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday ?? "");
  if (dayOfWeek < 0) throw new Error(`Zona horaria inválida: ${timeZone}`);
  return { year: value("year"), month: value("month"), day: value("day"), dayOfWeek };
}

function nextDueDate(rule: RecurrentSchedule, from: LocalDate): LocalDate {
  if (rule.frequency === "weekly") {
    return addDays(from, (rule.dayOfWeek - from.dayOfWeek + 7) % 7);
  }
  let year = from.year;
  let month = from.month;
  let day = Math.min(rule.dayOfMonth, daysInMonth(year, month));
  if (day < from.day) {
    month += 1;
    if (month === 13) {
      year += 1;
      month = 1;
    }
    day = Math.min(rule.dayOfMonth, daysInMonth(year, month));
  }
  return { year, month, day, dayOfWeek: 0 };
}

function reminderTime(due: LocalDate, timeZone: string): Date {
  return fromZonedTime(
    `${due.year}-${String(due.month).padStart(2, "0")}-${String(due.day).padStart(2, "0")}T${String(REMINDER_HOUR).padStart(2, "0")}:00:00`,
    timeZone,
  );
}

function addDays(date: LocalDate, days: number): LocalDate {
  const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: result.getUTCFullYear(), month: result.getUTCMonth() + 1, day: result.getUTCDate(), dayOfWeek: result.getUTCDay() };
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
