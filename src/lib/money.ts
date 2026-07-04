// Aritmética monetaria de Buckets. Ver spec §5.1/§5.2.
//
// REGLA DURA: NUNCA usar `number` crudo para montos. Pasá strings (de forms o de
// Prisma vía .toString()) cuando puedas; el float arruina la plata. Toda la app
// hace cuentas a través de estos helpers, nunca con operadores sobre `number`.
import Decimal from "decimal.js";

export type MoneyInput = string | number | Decimal;

/** Precisión de persistencia: matchea NUMERIC(18,4) en Postgres (§5.1). */
const DB_DECIMALS = 4;
/** Precisión de display por convención (ARS y USD muestran 2 decimales) (§5.2). */
const DISPLAY_DECIMALS = 2;
/** Banker's rounding: evita el sesgo sistemático del round-half-up (§5.2). */
const ROUNDING = Decimal.ROUND_HALF_EVEN;

/**
 * Construye un Decimal monetario validado. Rechaza valores no finitos (NaN,
 * Infinity) o strings no numéricas en vez de propagar basura hacia los balances.
 */
export function money(value: MoneyInput): Decimal {
  const d = new Decimal(value);
  if (!d.isFinite()) {
    throw new Error(`Monto inválido: ${String(value)}`);
  }
  return d;
}

export function add(a: MoneyInput, b: MoneyInput): Decimal {
  return money(a).plus(money(b));
}

export function sub(a: MoneyInput, b: MoneyInput): Decimal {
  return money(a).minus(money(b));
}

/** Suma una lista de montos. Lista vacía = 0 (identidad aditiva). */
export function sum(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(money(v)), new Decimal(0));
}

/** Redondea a la precisión de la DB (4 decimales, HALF_EVEN). Usar antes de persistir derivados. */
export function roundMoney(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(DB_DECIMALS, ROUNDING);
}

/**
 * String para mostrar al usuario: 2 decimales, HALF_EVEN. El símbolo de moneda y
 * los separadores de miles (locale) viven en la capa de presentación, no acá.
 */
export function formatMoney(value: MoneyInput): string {
  return money(value).toFixed(DISPLAY_DECIMALS, ROUNDING);
}

/**
 * Convierte entre ARS y USD con la cotización normalizada como PESOS POR DÓLAR.
 * Única función de conversión de la app: nunca operar rates a mano.
 */
export function fxConvert(
  amount: Decimal,
  from: string,
  to: string,
  arsPerUsd: Decimal,
): Decimal {
  if (from === to) return amount;
  if (arsPerUsd.isZero()) throw new Error("arsPerUsd no puede ser 0");
  if (from === "USD" && to === "ARS") return amount.times(arsPerUsd);
  if (from === "ARS" && to === "USD") return amount.div(arsPerUsd);
  throw new Error(`Par de monedas no soportado: ${from}→${to}`);
}
