import type { PrismaClient } from "@prisma/client";
import { archiveWealthAsset, createWealthAsset, getWealth, updateWealthAsset, updateWealthAssetInput, wealthAssetInput, wealthIdInput } from "../services/wealth";

const amount = { type: "string", pattern: "^\\d{1,14}(?:\\.\\d{1,4})?$" };
const date = { type: "string", format: "date", description: "Calendar date (YYYY-MM-DD)." };
const id = { type: "string", format: "uuid" };
const asset = {
  type: "object", additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 120 },
    currency: { type: "string", enum: ["ARS", "USD"] },
    resaleValue: amount, valuedOn: date, note: { type: "string", maxLength: 500 },
    debtKind: { type: "string", enum: ["none", "already_recorded", "external"] },
    debtAmount: { ...amount, description: "Only for external debt, in the asset currency." }, debtAsOf: date,
  },
  required: ["name", "currency", "resaleValue", "valuedOn", "debtKind"],
};
export const wealthTools = [
  {
    name: "get_wealth",
    description: "Read estimated net worth, including financial balances, unposted purchase installments, and manually valued goods and external liabilities. Not spendable cash.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "create_wealth_asset",
    description: "Record a non-cash asset at estimated resale value. External debt requires amount and estimate date. Choose already_recorded when the debt is already in Buckets. Does not change accounts, transactions, or budget.",
    inputSchema: asset,
  },
  {
    name: "update_wealth_asset",
    description: "Replace a non-cash asset's full valuation and debt entry. Does not change transactions, accounts, or budget.",
    inputSchema: { type: "object", additionalProperties: false, properties: { id, asset }, required: ["id", "asset"] },
  },
  {
    name: "archive_wealth_asset",
    description: "Exclude an owned non-cash asset from net worth without deleting its record. Does not record a sale, pay debt, or move money.",
    inputSchema: { type: "object", additionalProperties: false, properties: { id }, required: ["id"] },
  },
];

export function handleWealthTool(db: PrismaClient, userId: string, name: string, args: unknown) {
  switch (name) {
    case "get_wealth": return getWealth(db, userId);
    case "create_wealth_asset": return createWealthAsset(db, userId, wealthAssetInput.parse(args));
    case "update_wealth_asset": {
      const { id, asset } = updateWealthAssetInput.parse(args);
      return updateWealthAsset(db, userId, id, asset);
    }
    case "archive_wealth_asset": return archiveWealthAsset(db, userId, wealthIdInput.parse(args).id);
    default: throw new Error("Unknown wealth tool");
  }
}
