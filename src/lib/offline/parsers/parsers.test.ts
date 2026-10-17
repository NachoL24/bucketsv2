import { describe, expect, it } from "vitest";
import type { NativeNotification } from "../notification-capture";
import { groupNotificationCandidates } from "../notifications";
import { notificationCaptureConfiguration, parseCapturedNotifications, notificationParsers, type NotificationParser } from "./index";
const fixture = (source: string, rawText: string, id = "synthetic-1"): NativeNotification => ({ id, source, rawText, occurredAt: "2026-09-01T12:00:00Z" });

describe.each(["Galicia", "Google Wallet"])("%s parser fixtures", (source) => {
  it.each([
    ["Compra por ARS 1.234,56 en Comercio Sintético", "1234.56", "ARS", "expense"],
    ["Purchase USD 1,234.56 at Synthetic Shop", "1234.56", "USD", "expense"],
    ["Recibiste ARS 2500", "2500", "ARS", "income"],
    ["Transferencia ARS 123,45", "123.45", "ARS", "transfer"],
    ["Compra US$ 12.50", "12.5", "USD", "expense"],
    ["Pago ARS 123.45.", "123.45", "ARS", "expense"],
    ["Compra por 1234,56 ARS", "1234.56", "ARS", "expense"],
    ["Te envió USD 20", "20", "USD", "income"],
  ])("normalizes %s", async (text, amount, currency, direction) => {
    const [event] = await parseCapturedNotifications([fixture(source, text)]);
    expect(event).toMatchObject({ amount, currency, direction, confidence: "high", parseIssues: [] });
    expect(event.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each(["Clima: 24 grados, humedad 80%", "Código 123456, tarjeta 4242", "Compra sin importe ni moneda", "Devolución ARS 40", "Compra ARS 1.234", "Compra ARS 10.00 saldo ARS 100.00", "Compra USD 10 ARS 100", "Compra ARS -20"])("fails safely for %s", async (text) => {
    const [event] = await parseCapturedNotifications([fixture(source, text)]);
    if (/^(Clima|Código)/.test(text)) expect(event).toBeUndefined();
    else {
      expect(event.confidence).toBe("low");
      expect(event.parseIssues?.length).toBeGreaterThan(0);
      const grouped = groupNotificationCandidates([event]);
      expect(grouped[0].status).toBe("needs_review");
    }
  });
});

it("ignores dates/card digits when detecting the money amount", async () => {
  const [event] = await parseCapturedNotifications([fixture("Galicia", "Compra con tarjeta 4242 el 01/09 por ARS 1234,56")]);
  expect(event.amount).toBe("1234.56");
});
it("supports a new provider through the registry without listener changes", async () => {
  const extra: NotificationParser = {
    provider: "Synthetic", packageFragments: ["synthetic.bank"], financialTerms: ["purchase"],
    matches: (input) => input.source === "Synthetic",
    parse: (input) => ({ ...input, amount: "10", currency: "USD", provider: "Synthetic", direction: "expense", confidence: "high" }),
  };
  expect(notificationCaptureConfiguration([...notificationParsers, extra]).packageFragments).toContain("synthetic.bank");
  const [event] = await parseCapturedNotifications([fixture("Synthetic", "Synthetic purchase")], [...notificationParsers, extra]);
  expect(event.provider).toBe("Synthetic");
  await expect(parseCapturedNotifications([fixture("Unknown", "Purchase USD 10")])).resolves.toEqual([]);
});
it("uses stable diagnostic fingerprints without embedding raw text", async () => {
  const input = fixture("Galicia", "Compra ARS 20 referencia SYNTHETIC");
  const [first] = await parseCapturedNotifications([input]);
  const [retry] = await parseCapturedNotifications([{ ...input, id: "retry" }]);
  expect(first.fingerprint).toBe(retry.fingerprint);
  expect(first.fingerprint).not.toContain("SYNTHETIC");
});
it("does not merge distinct same-provider purchases or ambiguous amounts", async () => {
  const input = fixture("Galicia", "Compra ARS 20 en Comercio Sintético");
  const events = await parseCapturedNotifications([input, { ...input, id: "second", occurredAt: "2026-09-01T12:00:10Z" }]);
  expect(groupNotificationCandidates(events)).toHaveLength(2);
  const ambiguous = await parseCapturedNotifications([fixture("Galicia", "Compra sin moneda", "one"), fixture("Google Wallet", "Compra sin moneda", "two")]);
  expect(groupNotificationCandidates(ambiguous)).toHaveLength(2);
});
it("rejects malformed timestamps before creating review candidates", async () => {
  await expect(parseCapturedNotifications([{ ...fixture("Galicia", "Compra ARS 10"), occurredAt: "invalid" }])).resolves.toEqual([]);
});

it("never groups a receipt with a purchase just because amount and time match", async () => {
  const events = await parseCapturedNotifications([fixture("Galicia", "Recibiste ARS 20", "receipt"), fixture("Google Wallet", "Compra ARS 20", "purchase")]);
  expect(groupNotificationCandidates(events)).toHaveLength(2);
});

it.each(["Compra rechazada ARS 100", "Purchase declined USD 20", "Oferta: compra por ARS 50"])("ignores unsuccessful/marketing messages: %s", async (text) => {
  await expect(parseCapturedNotifications([fixture("Galicia", text)])).resolves.toEqual([]);
});
it("does not mistake an available balance for the purchase amount", async () => {
  const [event] = await parseCapturedNotifications([fixture("Galicia", "Compra en Comercio. Saldo disponible ARS 1000")]);
  expect(event.amount).toBe(""); expect(event.confidence).toBe("low");
});
it("keeps a matched provider parser failure reviewable", async () => {
  const broken = { ...notificationParsers[0], parse: () => { throw new Error("Synthetic parser failure"); } };
  const [event] = await parseCapturedNotifications([fixture("Galicia", "Compra ARS 50")], [broken]);
  expect(event).toMatchObject({ amount: "", currency: null, confidence: "low", parseIssues: ["parser_error"] });
});

it("does not guess the currency of an unqualified Wallet dollar sign", async () => {
  const [event] = await parseCapturedNotifications([fixture("Google Wallet", "Purchase $123.45 at Synthetic Shop")]);
  expect(event).toMatchObject({ amount: "123.45", currency: null, confidence: "low" });
});
it("keeps the local Galicia peso notation explicit in its adapter", async () => {
  const [event] = await parseCapturedNotifications([fixture("Galicia", "Compra $123,45")]);
  expect(event).toMatchObject({ amount: "123.45", currency: "ARS", confidence: "high" });
});
