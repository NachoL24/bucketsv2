import Decimal from "decimal.js";
import { fxConvert } from "@/lib/money";

type Currency = "ARS" | "USD";
// Keep intermediate FX arithmetic precise without changing Decimal globally.
const Calculation = Decimal.clone({ precision: 48 });

export interface PaymentReserveState {
  currency: Currency;
  sourceCurrency: Currency;
  debt: string;
  firm: string;
  reserved: string;
  fxRateUsdArs: string | null;
}

/** Nominal reserves stay nominal. A reference quote only determines a ceiling. */
export function paymentReserveCoverage(state: PaymentReserveState) {
  if (state.currency === state.sourceCurrency) throw new Error("La reserva debe estar en otra moneda.");
  const debt = new Calculation(state.debt);
  const firm = new Calculation(state.firm);
  const reserved = new Calculation(state.reserved);
  if (![debt, firm, reserved].every(value => value.isFinite())) throw new Error("Estado monetario inválido.");
  const target = debt.gt(0) ? debt : new Calculation(0);
  const gap = target.minus(firm);
  const rawRate = state.fxRateUsdArs === null ? null : new Calculation(state.fxRateUsdArs);
  const rate = rawRate?.isFinite() && rawRate.gt(0) ? rawRate : null;
  const sourceToCardRate = rate ? fxConvert(new Calculation(1), state.sourceCurrency, state.currency, rate) : null;
  const coverage = reserved.isZero() ? firm : rate
    ? firm.plus(fxConvert(reserved, state.sourceCurrency, state.currency, rate)) : null;
  const usesEstimate = gap.gt(0) && reserved.gt(0);
  const missingFx = usesEstimate && rate === null;
  // Reserve the ceiling in source units; never release a rounding shortfall.
  const needed = gap.lte(0) ? new Calculation(0) : rate
    ? fxConvert(gap, state.currency, state.sourceCurrency, rate).toDecimalPlaces(4, Decimal.ROUND_CEIL)
    : reserved;
  const excess = reserved.minus(needed);
  const maxRelease = !missingFx && reserved.gt(0) && excess.gt(0)
    ? Calculation.min(excess, "99999999999999.9999").toDecimalPlaces(4, Decimal.ROUND_FLOOR) : new Calculation(0);
  return {
    ...state,
    sourceToCardRate: sourceToCardRate?.toString() ?? null,
    coverage: coverage?.toString() ?? null,
    maxRelease: maxRelease.toString(),
    remainingAtMax: reserved.minus(maxRelease).toString(),
    usesEstimate,
    status: missingFx ? "missing_fx" as const : maxRelease.gt(0) ? "available" as const : "no_excess" as const,
  };
}
