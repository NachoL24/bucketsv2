import { fxConvert, money, roundMoney } from "@/lib/money";
import { suggestBucketExchanges } from "@/lib/exchange-buckets";
import { planFxAllocation, type FxSelection } from "@/lib/fx-allocation";

export type MovementCurrency = "ARS" | "USD";
export type MovementAccount = {
  id: string;
  name: string;
  type: string;
  currency: MovementCurrency;
};
export type MovementBucket = {
  id: string;
  name: string;
  currency: MovementCurrency;
  firm: string;
  reserves?: Record<string, string>;
  isPaymentBucket: boolean;
};
export type MovementOptions = {
  accounts: MovementAccount[];
  buckets: MovementBucket[];
  contacts: { id: string; name: string }[];
  fxRateUsdArs: string | null;
  toAssign?: { currency: string; amount: string }[];
};

type SharedCommandFields = {
  occurredAt?: string;
  description?: string;
  clientMutationId: string;
  origin?: "web" | "mobile";
};
export type MovementCreateCommand = SharedCommandFields & (
  | { type: "income"; accountToId: string; amountTo: string }
  | { type: "expense"; accountFromId: string; amountFrom: string; bucketId?: string; bucketAmount?: string; rate?: string; sharedWith?: string }
  | { type: "contact_expense"; contactId: string; bucketId: string; amount: string; bucketAmount: string }
  | { type: "transfer"; accountFromId: string; accountToId: string; amount: string }
  | { type: "exchange"; accountFromId: string; accountToId: string; amountFrom: string; amountTo: string; allocationSelections?: FxSelection[]; bucketConversions?: { bucketFromId: string; bucketToId: string; amountFrom: string; amountTo: string }[] }
  | { type: "credit_expense"; accountToId: string; bucketId: string; amountTo: string; bucketAmount?: string; rate?: string; sharedWith?: string }
  | { type: "credit_payment"; accountFromId: string; accountToId: string; amount: string }
) & {
  ruleMode?: "bypass";
  confirmedRuleId?: string;
  confirmedRuleVersion?: string;
};

export type MovementDraft = {
  type: "income" | "expense" | "contact_expense" | "transfer" | "credit_payment";
  amount: string;
  occurredDate?: string;
  description?: string;
  accountFromId?: string;
  accountToId?: string;
  bucketId?: string;
  contactId?: string;
  myShare?: string;
  sharedExpense?: boolean;
  sharedWith?: string;
  rate?: string;
  convertMatchedBuckets?: boolean;
  allocationSelections?: FxSelection[];
  amountReceived?: string;
  clientMutationId: string;
  origin?: "web" | "mobile";
};

function positive(value: string, label: string): void {
  if (!value.trim() || !money(value).gt(0)) throw new Error(`${label} debe ser mayor a 0.`);
}

export function localNoonIso(date: string | undefined): string | undefined {
  if (!date) return undefined;
  const value = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(value.getTime())) throw new Error("Fecha inválida.");
  return value.toISOString();
}

function account(options: MovementOptions, id: string | undefined, label: string): MovementAccount {
  const value = options.accounts.find((item) => item.id === id);
  if (!value) throw new Error(`Elegí ${label}.`);
  return value;
}

function assignableBucket(options: MovementOptions, id: string | undefined, required: boolean): MovementBucket | undefined {
  if (!id && !required) return undefined;
  const value = options.buckets.find((item) => item.id === id && !item.isPaymentBucket);
  if (!value) throw new Error("Elegí una categoría disponible.");
  return value;
}

export function buildMovementCommand(draft: MovementDraft, options: MovementOptions): MovementCreateCommand {
  positive(draft.amount, "El monto");
  const occurredAt = localNoonIso(draft.occurredDate);
  const description = draft.description?.trim() || undefined;
  const common = {
    ...(occurredAt ? { occurredAt } : {}),
    ...(description ? { description } : {}),
    clientMutationId: draft.clientMutationId,
    ...(draft.origin ? { origin: draft.origin } : {}),
  };

  switch (draft.type) {
    case "income": {
      const to = account(options, draft.accountToId, "una cuenta destino");
      if (to.type === "credit_card") throw new Error("El ingreso necesita una cuenta real.");
      return { ...common, type: "income", accountToId: to.id, amountTo: draft.amount };
    }
    case "expense": {
      const from = account(options, draft.accountFromId, "una cuenta");
      const bucket = assignableBucket(options, draft.bucketId, from.type === "credit_card");
      let bucketAmount: string | undefined;
      if (draft.sharedExpense) {
        positive(draft.myShare ?? "", "Tu parte");
        if (!money(draft.myShare!).lt(money(draft.amount))) throw new Error("Tu parte debe ser menor que el total del gasto.");
        bucketAmount = draft.myShare;
      }
      const fxRate = draft.rate?.trim() || options.fxRateUsdArs || undefined;
      const rate = bucket && bucket.currency !== from.currency ? fxRate : undefined;
      if (bucket && bucket.currency !== from.currency && !rate) throw new Error("Ingresá la cotización para usar una categoría en otra moneda.");
      if (rate) positive(rate, "La cotización");
      const sharedWith = draft.sharedExpense ? draft.sharedWith?.trim() || undefined : undefined;
      const extra = {
        ...(bucket ? { bucketId: bucket.id } : {}),
        ...(bucketAmount ? { bucketAmount } : {}),
        ...(rate ? { rate } : {}),
        ...(sharedWith ? { sharedWith } : {}),
      };
      return from.type === "credit_card"
        ? { ...common, type: "credit_expense", accountToId: from.id, bucketId: bucket!.id, amountTo: draft.amount, ...extra }
        : { ...common, type: "expense", accountFromId: from.id, amountFrom: draft.amount, ...extra };
    }
    case "contact_expense": {
      if (!options.contacts.some((item) => item.id === draft.contactId)) throw new Error("Elegí el contacto que pagó.");
      const bucket = assignableBucket(options, draft.bucketId, true)!;
      positive(draft.myShare ?? "", "Tu parte");
      if (money(draft.myShare!).gt(money(draft.amount))) throw new Error("Tu parte no puede superar el total pagado.");
      return { ...common, type: "contact_expense", contactId: draft.contactId!, bucketId: bucket.id, amount: draft.amount, bucketAmount: draft.myShare! };
    }
    case "transfer": {
      const from = account(options, draft.accountFromId, "una cuenta origen");
      const to = account(options, draft.accountToId, "una cuenta destino");
      if (from.type === "credit_card" || to.type === "credit_card") throw new Error("La transferencia necesita cuentas reales.");
      if (from.id === to.id) throw new Error("Elegí cuentas distintas.");
      if (from.currency === to.currency) return { ...common, type: "transfer", accountFromId: from.id, accountToId: to.id, amount: draft.amount };
      const rate = draft.rate?.trim() || options.fxRateUsdArs || undefined;
      if (!draft.amountReceived && (!rate || !money(rate).gt(0))) throw new Error("Ingresá la cotización (pesos por dólar).");
      if (draft.amountReceived) positive(draft.amountReceived, "Recibido neto");
      const amountToValue = draft.amountReceived ? money(draft.amountReceived) : fxConvert(money(draft.amount), from.currency, to.currency, money(rate!));
      const amountTo = roundMoney(amountToValue).toString();
      if (draft.allocationSelections) {
        planFxAllocation({ currencyFrom: from.currency, currencyTo: to.currency, amountFrom: draft.amount, amountTo, buckets: options.buckets, selections: draft.allocationSelections });
        return { ...common, type: "exchange", accountFromId: from.id, accountToId: to.id, amountFrom: draft.amount, amountTo, allocationSelections: draft.allocationSelections };
      }
      const bucketConversions = draft.convertMatchedBuckets
        ? suggestBucketExchanges(options.buckets, from.currency, draft.amount, amountTo).map(({ bucketFromId, bucketToId, amountFrom, amountTo: convertedTo }) => ({ bucketFromId, bucketToId, amountFrom, amountTo: convertedTo }))
        : [];
      return { ...common, type: "exchange", accountFromId: from.id, accountToId: to.id, amountFrom: draft.amount, amountTo, bucketConversions };
    }
    case "credit_payment": {
      const from = account(options, draft.accountFromId, "la cuenta desde la que pagás");
      const to = account(options, draft.accountToId, "la tarjeta");
      if (from.type === "credit_card" || to.type !== "credit_card") throw new Error("El pago debe ir desde una cuenta real hacia una tarjeta.");
      if (from.currency !== to.currency) throw new Error("La cuenta y la tarjeta deben tener la misma moneda.");
      return { ...common, type: "credit_payment", accountFromId: from.id, accountToId: to.id, amount: draft.amount };
    }
  }
}
