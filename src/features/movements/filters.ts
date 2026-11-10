import { z } from "zod";
export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Fecha inválida");
export const historyFilters = z
  .object({
    financialFlow: z.enum(["income", "expense"]).optional(),
    q: z.string().trim().max(200).optional(),
    accountId: z.string().uuid().optional(),
    bucketId: z.string().uuid().optional(),
    currency: z.enum(["ARS", "USD"]).optional(),
    type: z
      .enum([
        "income",
        "expense",
        "credit_expense",
        "purchase_refund",
        "credit_payment",
        "contact_expense",
        "transfer",
        "exchange",
        "bucket_transfer",
        "bucket_exchange",
        "adjustment",
      ])
      .optional(),
    start: dateOnly.optional(),
    end: dateOnly.optional(),
    source: z.string().max(80).optional(),
    installments: z.boolean().optional(),
    shared: z.boolean().optional(),
    pendingRecovery: z.boolean().optional(),
    uncategorized: z.boolean().optional(),
    page: z.number().int().min(0).max(100000).default(0),
  })
  .refine(
    (v) => !v.start || !v.end || v.start <= v.end,
    "El inicio debe preceder al fin",
  );
export type HistoryFilters = z.input<typeof historyFilters>;
export function historyQuery(filters: HistoryFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value !== undefined && value !== "") params.set(key, String(value));
  return params.toString();
}
export function filtersFromUrl(search: string): HistoryFilters {
  const values: Record<string, unknown> = Object.fromEntries(
    new URLSearchParams(search),
  );
  for (const key of [
    "shared",
    "pendingRecovery",
    "uncategorized",
    "installments",
  ])
    if (key in values) values[key] = values[key] === "true";
  if (values.page) values.page = Number(values.page);
  return historyFilters.safeParse(values).success
    ? historyFilters.parse(values)
    : { page: 0 };
}
