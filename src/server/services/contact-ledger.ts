import Decimal from "decimal.js";
import { money, type MoneyInput } from "@/lib/money";

/**
 * Normaliza el nombre de un contacto para usarlo como clave canónica de búsqueda / matching.
 * Aplica trim en los extremos, colapsa espacios en blanco internos repetidos y pasa a minúsculas.
 */
export function normalizeContactName(name: string): string {
  if (!name) return "";
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface CreateContactLedgerEntryInput {
  id?: string;
  contactId: string;
  currency: string;
  amount: MoneyInput;
  description?: string | null;
  date?: Date | string | null;
  movementId?: string | null;
}

export interface ContactLedgerEntry {
  id?: string;
  contactId: string;
  currency: string;
  amount: Decimal;
  description?: string | null;
  date?: Date | string | null;
  movementId?: string | null;
}

export type ContactBalances = Record<string, Record<string, Decimal>>;

export const CONTACT_LEDGER_CURRENCIES = ["ARS", "USD"] as const;
type ContactLedgerCurrency = (typeof CONTACT_LEDGER_CURRENCIES)[number];
const PERSISTED_DECIMAL_PLACES = 4;

function normalizeContactLedgerCurrency(value: string | undefined): ContactLedgerCurrency {
  const currency = value?.trim().toUpperCase();
  if (!currency || !CONTACT_LEDGER_CURRENCIES.includes(currency as ContactLedgerCurrency)) {
    throw new Error("currency must be ARS or USD");
  }
  return currency as ContactLedgerCurrency;
}

function requirePersistableAmount(value: MoneyInput): Decimal {
  const amount = money(value);
  if (amount.isZero()) throw new Error("Amount must be nonzero");
  if (amount.decimalPlaces() > PERSISTED_DECIMAL_PLACES) {
    throw new Error("Amount exceeds persisted decimal precision");
  }
  return amount;
}

/**
 * Valida y crea una entrada de cuenta corriente para un contacto.
 * El monto es con signo (positivo/negativo) y debe ser estrictamente distinto de cero.
 */
export function createContactLedgerEntry(
  input: CreateContactLedgerEntryInput,
): ContactLedgerEntry {
  const contactId = input.contactId?.trim();
  if (!contactId) {
    throw new Error("contactId is required and cannot be empty");
  }

  const currency = normalizeContactLedgerCurrency(input.currency);
  const parsedAmount = requirePersistableAmount(input.amount);

  return {
    ...(input.id ? { id: input.id } : {}),
    contactId,
    currency,
    amount: parsedAmount,
    description: input.description ?? null,
    date: input.date ?? null,
    movementId: input.movementId ?? null,
  };
}

/**
 * Calcula los saldos netos agrupados por contacto y por moneda.
 * No compensa ni convierte entre monedas (cada moneda se totaliza de forma independiente).
 * Valida que todas las entradas posean montos no nulos y distintos de cero.
 */
export function calculateContactBalances(
  entries: Array<ContactLedgerEntry | CreateContactLedgerEntryInput>,
): ContactBalances {
  const balances: ContactBalances = {};

  for (const entry of entries) {
    const contactId = entry.contactId?.trim();
    if (!contactId) {
      throw new Error("contactId is required and cannot be empty");
    }

    const currency = normalizeContactLedgerCurrency(entry.currency);
    const amt = requirePersistableAmount(entry.amount);

    if (!balances[contactId]) {
      balances[contactId] = {};
    }

    const current = balances[contactId][currency] ?? new Decimal(0);
    balances[contactId][currency] = current.plus(amt);
  }

  return balances;
}
