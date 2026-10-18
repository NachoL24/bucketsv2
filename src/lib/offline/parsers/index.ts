import Decimal from "decimal.js";
import type { NativeNotification } from "../notification-capture";
import type { NotificationCandidateInput } from "../notifications";

export type Direction = "expense" | "income" | "transfer" | "unknown";
export interface NotificationParser {
  provider: string;
  packageFragments: string[];
  financialTerms: string[];
  matches(input: NativeNotification): boolean;
  parse(input: NativeNotification): Omit<NotificationCandidateInput, "fingerprint"> | null;
}

const TERMS = ["compra", "pago", "consumo", "gastaste", "purchase", "paid", "charged", "recibiste", "acreditado", "depósito", "deposito", "transferencia", "transfer", "received", "te envió", "te envio", "recibió", "recibio", "enviaste", "transferiste", "devolución", "devolucion", "refund"];

// Only currency-anchored numbers are amounts; card suffixes and dates are not.
function readAmount(value: string): string | null {
  let normalized = value;
  const comma = value.lastIndexOf(",");
  const dot = value.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const european = comma > dot;
    const pattern = european ? /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/ : /^\d{1,3}(?:,\d{3})+\.\d{1,2}$/;
    if (!pattern.test(value)) return null;
    normalized = european ? value.replaceAll(".", "").replace(",", ".") : value.replaceAll(",", "");
  } else if (comma >= 0 || dot >= 0) {
    // A lone separator followed by three digits is locale-ambiguous.
    if (!/^\d+[.,]\d{1,2}$/.test(value)) return null;
    normalized = value.replace(",", ".");
  } else if (!/^\d+$/.test(value)) return null;
  const amount = new Decimal(normalized);
  return amount.isPositive() ? amount.toString() : null;
}

function parseFinancial(input: NativeNotification, provider: string, merchantPattern: RegExp): Omit<NotificationCandidateInput, "fingerprint"> | null {
  const text = input.rawText;
  const lower = text.toLocaleLowerCase("es-AR");
  if (/rechazad[oa]|declined|fallid[oa]|cancelad[oa]|\boferta\b|promoci[oó]n/.test(lower)) return null;
  const refund = /devoluci[oó]n|refund/.test(lower);
  const direction: Direction = refund ? "unknown"
    : /transferencia|transferiste|enviaste|\btransfer\b/.test(lower) ? "transfer"
    : /recibiste|recibi[oó]|te envi[oó]|acreditad[oa]|dep[oó]sito|\breceived\b/.test(lower) ? "income"
    : /compra|pago|consumo|gastaste|purchase|\bpaid\b|charged/.test(lower) ? "expense" : "unknown";
  if (direction === "unknown" && !refund) return null;
  const matches = [...text.matchAll(/(US\$|U\$S|USD|ARS|\$)\s*(-?\d(?:[\d.,]*\d)?)(?=$|\s|[.,;:!?])/gi)].map((match) => ({ currency: match[1], value: match[2] }));
  for (const match of text.matchAll(/(-?\d(?:[\d.,]*\d)?)\s*(USD|ARS|U\$S|US\$)(?=$|\s|[.,;:!?])/gi)) {
    matches.push({ currency: match[2], value: match[1] });
  }
  const currencies = new Set(matches.map((match) => /^(US\$|U\$S|USD)$/i.test(match.currency) ? "USD" as const : match.currency === "$" && provider === "Google Pay" ? null : "ARS" as const));
  const amounts = matches.map((match) => readAmount(match.value));
  const unique = new Set(amounts);
  const amount = amounts.length > 0 && !amounts.includes(null) && unique.size === 1 && !/saldo|balance|disponible|l[ií]mite/.test(lower) ? amounts[0]! : "";
  const currency = currencies.size === 1 ? [...currencies][0] : null;
  const issues: string[] = [];
  if (!amount) issues.push("amount_requires_review");
  if (!currency) issues.push("currency_requires_review");
  if (refund) issues.push("refund_requires_review");
  const merchant = merchantPattern.exec(text)?.[1]?.trim();
  return {
    id: input.id, source: provider, provider, direction, amount, currency,
    occurredAt: input.occurredAt, rawText: text,
    merchant: merchant || undefined,
    confidence: issues.length ? "low" : "high", parseIssues: issues,
  };
}

export const galiciaParser: NotificationParser = {
  provider: "Galicia", packageFragments: ["galicia"], financialTerms: TERMS,
  matches: (input) => /galicia/i.test(input.packageName ?? input.source),
  parse: (input) => parseFinancial(input, "Galicia", /\ben\s+([^\n.!?]+?)(?:\s+(?:por|con tu tarjeta)\b|[\n.!?]|$)/i),
};
export const googleWalletParser: NotificationParser = {
  provider: "Google Pay", packageFragments: ["google.android.apps.walletnfcrel"], financialTerms: TERMS,
  matches: (input) => /google(?:\.android\.apps\.walletnfcrel|\s*(?:pay|wallet))/i.test(input.packageName ?? input.source),
  parse: (input) => parseFinancial(input, "Google Pay", /\b(?:en|at)\s+([^\n.!?]+?)(?:\s+(?:por|with your)\b|[\n.!?]|$)/i),
};

export const notificationParsers: readonly NotificationParser[] = [galiciaParser, googleWalletParser];
export function notificationCaptureConfiguration(parsers = notificationParsers) {
  return {
    packageFragments: [...new Set(parsers.flatMap((parser) => parser.packageFragments))],
    financialTerms: [...new Set(parsers.flatMap((parser) => parser.financialTerms))],
  };
}

export async function parseCapturedNotifications(inputs: NativeNotification[], parsers = notificationParsers): Promise<NotificationCandidateInput[]> {
  const parsed: NotificationCandidateInput[] = [];
  for (const input of inputs) {
    if (!input || typeof input.rawText !== "string" || typeof input.source !== "string" ||
        typeof input.id !== "string" || !input.id || typeof input.occurredAt !== "string" || Number.isNaN(Date.parse(input.occurredAt))) continue;
    const parser = parsers.find((parser) => parser.matches(input));
    if (!parser) continue;
    let event: Omit<NotificationCandidateInput, "fingerprint"> | null;
    try { event = parser.parse(input); }
    catch {
      event = { id: input.id, source: parser.provider, provider: parser.provider,
        rawText: input.rawText, occurredAt: input.occurredAt, amount: "", currency: null,
        direction: "unknown", confidence: "low", parseIssues: ["parser_error"] };
    }
    if (!event) continue;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${event.provider}\0${event.occurredAt}\0${event.rawText}`));
    parsed.push({ ...event, fingerprint: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") });
  }
  return parsed;
}
