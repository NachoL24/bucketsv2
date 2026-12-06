import { formatMoney } from "./money";

export function formatNativeCurrency(value: string, currency: string): string {
  const [whole, fraction] = formatMoney(value).split(".");
  const formatter = new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // Group the exact integer with Intl and insert the already rounded cents.
  // The sign of a negative sub-unit amount would be lost with BigInt alone.
  const integer = whole === "-0" ? -0 : BigInt(whole);
  return formatter.formatToParts(integer)
    .map((part) => part.type === "fraction" ? fraction : part.value)
    .join("");
}
