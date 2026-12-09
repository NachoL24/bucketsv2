import { describe, expect, it } from "vitest";
import { money } from "@/lib/money";
import { retainCloseInstallmentFunding as retain } from "./budget-month-close-installment-reserves";

const slice = (currency: string, amount: string) => ({ bucketId: "health", currency, amount });
const envelope = (firm: string, reserves: Record<string, string> = {}) => ({ id: "health", currency: "ARS", firm, reserves });
const plans = (amount: string) => new Map([["health", money(amount)]]);

describe("installment funding during historical month close", () => {
  it("keeps only what future installments still need, after current-month activity", () => {
    const release = [slice("ARS", "-180")];
    expect(retain([envelope("200")], plans("100"), release, release, [], "ARS", null)).toEqual({
      retained: [slice("ARS", "80")], offsets: [slice("ARS", "-100")], nativeCashOffsets: [slice("ARS", "-100")],
    });
  });

  it("keeps mixed-currency funding without creating funds or changing currency", () => {
    const release = [slice("ARS", "180"), slice("USD", "-40")];
    const cash = [slice("USD", "-40")];
    expect(retain([envelope("-160", { USD: "40" })], plans("350"), release, cash, [], "ARS", money("10"))).toEqual({
      retained: [slice("USD", "22")],
      offsets: [slice("ARS", "180"), slice("USD", "-18")], nativeCashOffsets: [slice("USD", "-18")],
    });
  });

  it("does not undo an explicit old-deficit allocation or keep money for an excluded series", () => {
    const release = [slice("ARS", "-90")];
    expect(retain([envelope("100")], plans("100"), release, release, [slice("ARS", "50")], "ARS", null)?.offsets)
      .toEqual([slice("ARS", "-50")]);
    expect(retain([envelope("100")], new Map(), release, release, [], "ARS", null)?.retained).toEqual([]);
  });

  it("does not move money to a category with no backing and fails closed without required FX", () => {
    const release = [slice("USD", "-20")];
    expect(retain([envelope("0", { USD: "20" })], plans("100"), release, release, [], "ARS", null)).toBeNull();
    expect(retain([envelope("-200", { USD: "20" })], plans("100"), release, release, [], "ARS", money("10"))?.retained).toEqual([]);
  });
});
