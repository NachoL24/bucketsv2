import { z } from "zod";
export const moduleIds = [
  "money",
  "worth",
  "distribution",
  "health",
  "cards",
  "activity",
  "accounts",
  "recoveries",
] as const;
export type DashboardModule = (typeof moduleIds)[number];
export const moduleLabels: Record<DashboardModule, string> = {
  money: "Dinero y presupuesto",
  worth: "Patrimonio",
  distribution: "Distribución de fondos",
  health: "Salud de buckets",
  cards: "Tarjetas",
  activity: "Actividad reciente",
  accounts: "Cuentas",
  recoveries: "A recuperar",
};
export const dashboardPreferences = z
  .object({
    version: z.literal(1),
    order: z
      .array(z.enum(moduleIds))
      .length(moduleIds.length)
      .refine(
        (ids) => new Set(ids).size === moduleIds.length,
        "Cada módulo debe aparecer una vez.",
      ),
    hidden: z
      .array(z.enum(moduleIds))
      .max(moduleIds.length)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Hay módulos repetidos.",
      ),
  })
  .strict();
export type DashboardPreferences = z.infer<typeof dashboardPreferences>;
export function preset(
  name: "simple" | "budget" | "patrimonio",
): DashboardPreferences {
  if (name === "simple")
    return {
      version: 1,
      order: [...moduleIds],
      hidden: ["distribution", "health", "cards", "accounts"],
    };
  if (name === "patrimonio")
    return {
      version: 1,
      order: [
        "worth",
        "accounts",
        "cards",
        "money",
        "activity",
        "recoveries",
        "health",
        "distribution",
      ],
      hidden: ["distribution", "health"],
    };
  return { version: 1, order: ["health", "money", "cards", "activity", "accounts", "recoveries", "distribution", "worth"], hidden: [] };
}
export function parsePreferences(value: unknown): DashboardPreferences {
  const parsed = dashboardPreferences.safeParse(value);
  return parsed.success ? parsed.data : preset("budget");
}
