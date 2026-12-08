import { z } from "zod";
import { money } from "@/lib/money";

// Signed NUMERIC(18,4) inputs. Parse decimal text only; no FX or floats.
export const historicalBalancePattern = "^-?(0|[1-9][0-9]{0,13})(\\.[0-9]{1,4})?$";
const nativeBalance = z.string().regex(new RegExp(historicalBalancePattern));
export const historicalAccountAnchorInput = z.object({
  accountId: z.string().uuid(),
  currency: z.enum(["ARS", "USD"]),
  opening: nativeBalance.optional(),
  closing: nativeBalance.optional(),
}).strict().refine(({ opening, closing }) => opening !== undefined || closing !== undefined, {
  message: "Indicá al menos un saldo de apertura o de cierre.",
});

type Anchor = z.infer<typeof historicalAccountAnchorInput>;
type LedgerAccount = {
  id: string;
  currency: string;
  openingLedger: string;
  closingLedger: string;
};

function compare(ledger: string, reported?: string) {
  if (reported === undefined) return { status: "missing" as const, ledger, reported: null, difference: null };
  const actual = money(ledger);
  const expected = money(reported);
  return {
    status: actual.eq(expected) ? "match" as const : "mismatch" as const,
    ledger, reported: expected.toFixed(),
    difference: actual.minus(expected).toFixed(),
  };
}

export function compareHistoricalAccountAnchors(accounts: LedgerAccount[], anchors: Anchor[]) {
  const supplied = new Map(anchors.map((anchor) => [anchor.accountId, anchor]));
  return {
    mode: "read_only" as const,
    source: "user_supplied_not_persisted" as const,
    accounts: accounts.map((account) => {
      const anchor = supplied.get(account.id);
      const compatible = anchor?.currency === account.currency;
      return {
        accountId: account.id,
        currency: account.currency,
        currencyMismatch: anchor !== undefined && !compatible,
        opening: compare(account.openingLedger, compatible ? anchor.opening : undefined),
        closing: compare(account.closingLedger, compatible ? anchor.closing : undefined),
      };
    }),
  };
}

/** Readiness for the cash component of a budget close, not an issuer statement
 * or permission to close. Evidence is supplied independently and compared in
 * native currency. Card debt is checked through its separate statement flow. */
export function assessHistoricalCashEvidence(
  accounts: (LedgerAccount & { type: string; relevantAtCutoff: boolean })[],
  comparison: ReturnType<typeof compareHistoricalAccountAnchors>,
) {
  const byId = new Map(comparison.accounts.map((row) => [row.accountId, row]));
  const rows = accounts.filter((account) => account.type !== "credit_card" && account.relevantAtCutoff)
    .map(({ id, currency }) => {
      const evidence = byId.get(id);
      return {
        accountId: id, currency,
        opening: evidence?.currencyMismatch ? "currency_mismatch" as const : evidence?.opening.status ?? "missing",
        closing: evidence?.currencyMismatch ? "currency_mismatch" as const : evidence?.closing.status ?? "missing",
      };
    });
  return {
    accounts: rows,
    allCashAnchorsMatch: rows.every((row) => row.opening === "match" && row.closing === "match"),
  };
}
