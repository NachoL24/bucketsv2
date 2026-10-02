import { money, roundMoney } from "@/lib/money";

export interface ExchangeBucket {
  id: string;
  name: string;
  currency: "ARS" | "USD";
  firm: string;
  isPaymentBucket: boolean;
}

export interface BucketExchangeSuggestion {
  bucketFromId: string;
  bucketToId: string;
  bucketName: string;
  amountFrom: string;
  amountTo: string;
}

function normalizedName(name: string): string {
  return name.trim().normalize("NFKC").toLocaleLowerCase("es-AR");
}

/** Suggests auditable USD/ARS (or ARS/USD) envelope conversions by matching names. */
export function suggestBucketExchanges(
  buckets: ExchangeBucket[],
  currencyFrom: "ARS" | "USD",
  amountFrom: string,
  amountTo: string,
): BucketExchangeSuggestion[] {
  const source = buckets.filter(
    (b) => b.currency === currencyFrom && !b.isPaymentBucket && money(b.firm).gt(0),
  );
  const currencyTo = currencyFrom === "USD" ? "ARS" : "USD";
  const destinations = buckets.filter(
    (b) => b.currency === currencyTo && !b.isPaymentBucket,
  );
  const usedDestinations = new Set<string>();
  let remaining = money(amountFrom);
  const ratio = money(amountTo).div(amountFrom);
  const suggestions: BucketExchangeSuggestion[] = [];

  for (const from of source) {
    if (!remaining.gt(0)) break;
    const name = normalizedName(from.name);
    if (!name) continue;
    const to = destinations.find(
      (candidate) => !usedDestinations.has(candidate.id) && normalizedName(candidate.name) === name,
    );
    if (!to) continue;
    usedDestinations.add(to.id);

    const convertedFrom = money(from.firm).lt(remaining)
      ? money(from.firm)
      : remaining;
    const convertedTo = roundMoney(convertedFrom.times(ratio));
    if (!convertedTo.gt(0)) continue;
    suggestions.push({
      bucketFromId: from.id,
      bucketToId: to.id,
      bucketName: from.name,
      amountFrom: roundMoney(convertedFrom).toString(),
      amountTo: convertedTo.toString(),
    });
    remaining = remaining.minus(convertedFrom);
  }

  return suggestions;
}
