import Decimal from "decimal.js";
import { fxConvert, money, sum } from "@/lib/money";

// Reserve in one native currency, without selling it. A full reservation rounds
// up to the minimum native unit per installment; a partial reservation never
// exceeds the explicitly approved native amount.
export function planInstallmentReservation(
  dues: string[],
  chargeCurrency: "ARS" | "USD",
  sourceCurrency: "ARS" | "USD",
  rate: Decimal | null,
  amount?: string,
) {
  const convert = (value: Decimal) => {
    if (sourceCurrency === chargeCurrency) return value;
    if (!rate?.gt(0)) throw new Error("Necesitás una cotización positiva para reservar en otra moneda.");
    return fxConvert(value, chargeCurrency, sourceCurrency, rate);
  };
  const each = dues.map(due => convert(money(due)).toDecimalPlaces(4, Decimal.ROUND_UP));
  const full = sum(each);
  if (amount === undefined) return { full, amounts: each };
  const requested = money(amount);
  if (requested.gt(full)) throw new Error("La reserva no puede superar el total pendiente de la compra.");
  // Cumulative floor avoids accumulating rounding errors and keeps every item
  // bounded by its own full reservation.
  let weight = money(0);
  let assigned = money(0);
  const amounts = each.map(value => {
    weight = weight.plus(value);
    const through = requested.mul(weight).div(full).toDecimalPlaces(4, Decimal.ROUND_DOWN);
    const delta = through.minus(assigned);
    assigned = through;
    return delta;
  });
  return { full, amounts };
}
