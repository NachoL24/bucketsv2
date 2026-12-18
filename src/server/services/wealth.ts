import type { Currency, Prisma, PrismaClient, WealthAsset } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { z } from "zod";
import { fxConvert, money, roundMoney } from "@/lib/money";
import { getOverview } from "./overview";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + "T00:00:00Z");
  return value.slice(0, 4) !== "0000" && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, "Fecha inválida");
const amount = z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/);
const common = {
  name: z.string().trim().min(1).max(120),
  currency: z.enum(["ARS", "USD"]),
  resaleValue: amount,
  valuedOn: dateOnly,
  note: z.string().trim().max(500).optional(),
};
export const wealthAssetInput = z.discriminatedUnion("debtKind", [
  z.object({ ...common, debtKind: z.literal("none") }).strict(),
  z.object({ ...common, debtKind: z.literal("already_recorded") }).strict(),
  z.object({ ...common, debtKind: z.literal("external"), debtAmount: amount.refine(v => !/^0+(?:\.0+)?$/.test(v)), debtAsOf: dateOnly }).strict(),
]);
export const wealthIdInput = z.object({ id: z.string().uuid() }).strict();
export const updateWealthAssetInput = wealthIdInput.extend({ asset: wealthAssetInput }).strict();
type Db = PrismaClient | Prisma.TransactionClient;
type AssetInput = z.infer<typeof wealthAssetInput>;
type MoneyRow = { currency: string; amount: string };
type AssetPosition = Pick<ReturnType<typeof assetDto>, "currency" | "resaleValue" | "debtKind" | "debtAmount">;

function assetDto(row: WealthAsset) {
  return {
    id: row.id, name: row.name, currency: row.currency, resaleValue: row.resaleValue.toString(),
    valuedOn: row.valuedOn.toISOString().slice(0, 10), debtKind: row.debtKind,
    debtAmount: row.debtAmount?.toString() ?? null, debtAsOf: row.debtAsOf?.toISOString().slice(0, 10) ?? null,
    note: row.note,
  };
}

function assetData(asset: AssetInput) {
  return {
    name: asset.name, currency: asset.currency, resaleValue: asset.resaleValue,
    valuedOn: new Date(asset.valuedOn + "T00:00:00Z"), debtKind: asset.debtKind,
    debtAmount: asset.debtKind === "external" ? asset.debtAmount : null,
    debtAsOf: asset.debtKind === "external" ? new Date(asset.debtAsOf + "T00:00:00Z") : null,
    note: asset.note || null,
  };
}

export async function createWealthAsset(db: Db, userId: string, asset: AssetInput) {
  return assetDto(await db.wealthAsset.create({ data: { userId, ...assetData(asset) } }));
}
export async function updateWealthAsset(db: Db, userId: string, id: string, asset: AssetInput) {
  try {
    return assetDto(await db.wealthAsset.update({ where: { id, userId, archivedAt: null }, data: assetData(asset) }));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025")
      throw new TRPCError({ code: "NOT_FOUND", message: "Bien no encontrado" });
    throw error;
  }
}
export async function archiveWealthAsset(db: Db, userId: string, id: string) {
  const result = await db.wealthAsset.updateMany({ where: { id, userId, archivedAt: null }, data: { archivedAt: new Date() } });
  if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "Bien no encontrado" });
  return { id, archived: true as const };
}

export function calculateWealth(financial: readonly MoneyRow[], unposted: readonly MoneyRow[], assets: readonly AssetPosition[], fxRateUsdArs: string | null) {
  const rows = (["ARS", "USD"] as const).map(currency => {
    const byCurrency = (values: readonly MoneyRow[]) => values.reduce((total, row) =>
      row.currency === currency ? total.plus(money(row.amount)) : total, new Decimal(0));
    const ledgerNet = byCurrency(financial);
    const pendingInstallments = byCurrency(unposted);
    let goods = new Decimal(0);
    let externalDebt = new Decimal(0);
    for (const asset of assets) if (asset.currency === currency) {
      goods = goods.plus(money(asset.resaleValue));
      if (asset.debtKind === "external" && asset.debtAmount !== null)
        externalDebt = externalDebt.plus(money(asset.debtAmount));
    }
    const financialNet = ledgerNet.minus(pendingInstallments);
    const goodsNet = goods.minus(externalDebt);
    return {
      currency, ledgerNet: ledgerNet.toString(), pendingInstallments: pendingInstallments.toString(),
      financialNet: financialNet.toString(), goods: goods.toString(), externalDebt: externalDebt.toString(),
      goodsNet: goodsNet.toString(), net: financialNet.plus(goodsNet).toString(),
    };
  });
  const rate = fxRateUsdArs === null ? null : money(fxRateUsdArs);
  const usableRate = rate?.gt(0) ? rate : null;
  const [ars, usd] = rows;
  function equivalent(to: Currency) {
    const [local, foreign] = to === "ARS" ? [ars, usd] : [usd, ars];
    const foreignNet = money(foreign.net);
    if (foreignNet.isZero()) return local.net;
    return usableRate ? roundMoney(money(local.net).plus(fxConvert(foreignNet, foreign.currency, to, usableRate))).toString() : null;
  }
  return { rows, fxRateUsdArs: usableRate?.toString() ?? null, totalArs: equivalent("ARS"), totalUsd: equivalent("USD") };
}

export function getWealth(db: PrismaClient, userId: string) {
  // Posting a planned installment changes both lists atomically; query one snapshot.
  return db.$transaction(tx => readWealth(tx, userId), { isolationLevel: "RepeatableRead" });
}

async function readWealth(db: Prisma.TransactionClient, userId: string) {
  return readWealthFromOverview(db, userId, await getOverview(db, userId));
}

/** Call inside the same read transaction as the supplied ledger snapshot. */
export async function readWealthFromOverview(db: Prisma.TransactionClient, userId: string,
  overview: Pick<Awaited<ReturnType<typeof getOverview>>, "netWorth" | "fxRateUsdArs">,
) {
  const [goods, pending] = await Promise.all([
    db.wealthAsset.findMany({ where: { userId, archivedAt: null }, orderBy: [{ valuedOn: "desc" }, { id: "asc" }] }),
    db.installment.findMany({
      where: { userId, status: "planned", movementId: null, series: { userId } },
      select: { amount: true, series: { select: { currency: true } } },
    }),
  ]);
  const assets = goods.map(assetDto);
  const unposted = pending.map(item => ({ currency: item.series.currency, amount: item.amount.toString() }));
  return { assets, ...calculateWealth(overview.netWorth.netWorthByCurrency, unposted, assets, overview.fxRateUsdArs) };
}
