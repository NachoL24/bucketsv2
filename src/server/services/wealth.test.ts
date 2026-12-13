import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { requiredToolScope } from "../mcp/scopes";
import { archiveWealthAsset, calculateWealth, updateWealthAsset, wealthAssetInput } from "./wealth";

const example = { name: "Sample equipment", currency: "ARS", resaleValue: "80", valuedOn: "2026-10-05", debtKind: "external", debtAmount: "100", debtAsOf: "2026-10-05" } as const;

describe("non-cash wealth", () => {
  it("keeps negative equity, subtracts unposted installments and never counts recorded card debt twice", () => {
    const result = calculateWealth([{ currency: "ARS", amount: "1000" }], [{ currency: "ARS", amount: "50" }], [
      { ...example },
      { currency: "ARS", resaleValue: "30", debtKind: "already_recorded", debtAmount: "80" },
    ], null);
    expect(result.rows[0]).toMatchObject({ financialNet: "950", goods: "110", externalDebt: "100", goodsNet: "10", net: "960" });
    expect(result.totalArs).toBe("960");
    expect(result.totalUsd).toBeNull();
  });

  it("retains nominal balances when a reference is missing and rounds a configured conversion", () => {
    const financial = [{ currency: "ARS", amount: "15" }, { currency: "USD", amount: "1" }] as const;
    const assets = [{ ...example }];
    expect(calculateWealth(financial, [], assets, null)).toMatchObject({ totalArs: null, totalUsd: null });
    expect(calculateWealth(financial, [], assets, "1500")).toMatchObject({ totalArs: "1495", totalUsd: "0.9967" });
  });

  it("requires valid valuation dates and only accepts liability data for external debt", () => {
    expect(wealthAssetInput.safeParse(example).success).toBe(true);
    expect(wealthAssetInput.safeParse({ ...example, valuedOn: "2026-02-30" }).success).toBe(false);
    expect(wealthAssetInput.safeParse({ ...example, debtAmount: "0" }).success).toBe(false);
    expect(wealthAssetInput.safeParse({ ...example, debtKind: "already_recorded" }).success).toBe(false);
  });

  it("scopes mutations to the authenticated owner's active goods", async () => {
    const update = vi.fn().mockRejectedValue({ code: "P2025" });
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const db = { wealthAsset: { update, updateMany } } as unknown as PrismaClient;
    await expect(updateWealthAsset(db, "caller", "other-asset", example)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(archiveWealthAsset(db, "caller", "other-asset")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const where = { id: "other-asset", userId: "caller", archivedAt: null };
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(requiredToolScope("get_wealth")).toBe("buckets:read");
    expect(requiredToolScope("create_wealth_asset")).toBe("buckets:write");
  });
});
